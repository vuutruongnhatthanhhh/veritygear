import { createHmac, timingSafeEqual } from "node:crypto";
import { sendPaidOrderNotifications, type PaidOrderRow } from "@/lib/orderNotification";
import { capturePayPalOrder, getPayPalOrder, PayPalApiError, type PayPalOrder } from "@/lib/paypal";
import { SITE_URL } from "@/lib/seo";
import { createAdminClient } from "@/lib/supabase/admin";

type PaymentStatus = "unpaid" | "paid" | "cancelled" | "failed";
type PayPalOrderAction = "capture" | "check" | "cancel";
type PayPalOrderRef = { paypalId: string } | { orderCode: string };
type PayPalOrderRow = PaidOrderRow & {
  id: number;
  user_id: string | null;
  payment_status: PaymentStatus;
  paypal_order_id: string;
  paypal_amount_usd: number;
};

export function paypalReturnUrl(orderCode: string, locale: string, guestToken?: string | null) {
  const url = new URL("/api/paypal/return", SITE_URL);
  url.searchParams.set("oc", orderCode);
  url.searchParams.set("lang", locale);
  if (guestToken) url.searchParams.set("t", guestToken);
  return url;
}

function cancelSignature(orderCode: string) {
  const secret = process.env.PAYPAL_CLIENT_SECRET?.trim();
  return secret ? createHmac("sha256", secret).update(`veritygear-paypal-cancel:${orderCode}`).digest("hex") : null;
}

export function paypalCancelUrl(orderCode: string, locale: string, guestToken?: string | null) {
  const signature = cancelSignature(orderCode);
  if (!signature) throw new Error("PayPal cancellation is unavailable");
  const url = paypalReturnUrl(orderCode, locale, guestToken);
  url.searchParams.set("cancel", signature);
  return url;
}

export function verifyPayPalCancel(orderCode: string, signature: string) {
  const expected = cancelSignature(orderCode);
  return !!expected && /^[\da-f]{64}$/.test(signature)
    && timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"));
}

export async function findPayPalOrder(ref: PayPalOrderRef): Promise<PayPalOrderRow | null> {
  const [column, value] = "paypalId" in ref ? ["paypal_order_id", ref.paypalId] : ["order_code", ref.orderCode];
  const { data, error } = await createAdminClient()
    .from("orders")
    .select("*, order_items(*)")
    .eq("payment_method", "paypal")
    .not("paypal_order_id", "is", null)
    .eq(column, value)
    .maybeSingle();
  if (error) throw error;
  return data;
}

function getPurchaseUnit(remote: PayPalOrder, order: PayPalOrderRow) {
  const unit = remote.purchase_units?.[0];
  if (remote.id !== order.paypal_order_id || remote.purchase_units?.length !== 1 || unit?.reference_id !== order.order_code) {
    throw new Error(`PayPal order does not match ${order.order_code}`);
  }
  return unit;
}

const FUNDING_FAILURES = new Set([
  "INSTRUMENT_DECLINED",
  "REDIRECT_PAYER_FOR_ALTERNATE_FUNDING",
  "MAX_NUMBER_OF_PAYMENT_ATTEMPTS_EXCEEDED",
  "PAYMENT_DENIED",
  "PAYER_CANNOT_PAY",
  "TRANSACTION_REFUSED",
]);

const AWAITING_APPROVAL = new Set(["CREATED", "SAVED", "PAYER_ACTION_REQUIRED"]);

export async function settlePayPalOrder(order: PayPalOrderRow, action: PayPalOrderAction): Promise<PaymentStatus> {
  if (order.payment_status === "paid") return "paid";

  let remote = await getPayPalOrder(order.paypal_order_id);
  let fundingFailed = false;
  if (action === "capture" && order.payment_status === "unpaid" && remote.status === "APPROVED") {
    const amount = getPurchaseUnit(remote, order).amount;
    if (amount?.currency_code !== "USD" || Number(amount.value) !== order.paypal_amount_usd) {
      throw new Error(`PayPal order amount does not match ${order.order_code}`);
    }
    try {
      remote = await capturePayPalOrder(order.paypal_order_id);
    } catch (error) {
      // A simultaneous webhook or an earlier request may already have captured it.
      remote = await getPayPalOrder(order.paypal_order_id);
      if (remote.status === "APPROVED" && error instanceof PayPalApiError && error.issue && FUNDING_FAILURES.has(error.issue)) {
        fundingFailed = true;
      } else if (remote.status !== "COMPLETED" && remote.status !== "VOIDED") {
        throw error;
      }
    }
  }

  const capture = remote.status === "COMPLETED" ? getPurchaseUnit(remote, order).payments?.captures?.[0] : undefined;
  let paymentStatus: PaymentStatus;
  if (capture?.status === "COMPLETED") {
    if (!capture.id || capture.amount?.currency_code !== "USD" || Number(capture.amount.value) !== order.paypal_amount_usd) {
      throw new Error(`PayPal capture amount or ID does not match ${order.order_code}`);
    }
    paymentStatus = "paid";
  } else if (
    fundingFailed || capture?.status === "DECLINED" || capture?.status === "DENIED" || capture?.status === "FAILED"
    || remote.status === "VOIDED" || (action === "cancel" && AWAITING_APPROVAL.has(remote.status))
  ) {
    paymentStatus = "cancelled";
  } else {
    return order.payment_status;
  }

  const admin = createAdminClient();
  const now = new Date().toISOString();
  // A verified capture can arrive after a cancellation or failure was recorded.
  const previousStatuses = paymentStatus === "paid" ? ["unpaid", "cancelled", "failed"] : ["unpaid"];
  const { data: updated, error } = await admin
    .from("orders")
    .update({
      payment_status: paymentStatus,
      updated_at: now,
      ...(paymentStatus === "paid" ? { paid_at: now, paypal_capture_id: capture?.id } : {}),
    })
    .eq("id", order.id)
    .in("payment_status", previousStatuses)
    .select("payment_status")
    .maybeSingle();
  if (error) throw error;
  if (updated) {
    if (paymentStatus === "paid") await sendPaidOrderNotifications(order, "paypal", order.paypal_amount_usd);
    return paymentStatus;
  }

  // Another request won the update. Read the state it committed.
  return (await findPayPalOrder({ paypalId: order.paypal_order_id }))?.payment_status ?? "unpaid";
}
