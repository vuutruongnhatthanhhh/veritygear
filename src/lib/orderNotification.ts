import { createAdminClient } from "@/lib/supabase/admin";
import { getTransporter, hasSmtpConfig, getMailFrom, emailLayout, emailButtonHtml } from "@/lib/mailer";
import { formatVnd, formatPrice, formatPayPalUsd } from "@/lib/format";
import { absoluteUrl } from "@/lib/seo";
import type { PaymentMethod } from "@/lib/types";

const DEFAULT_USD_TO_VND = 25000;

type CartItemInput = { slug: string; name: string; image: string; price: number; qty: number };

export type NewOrderEmailFields = {
  orderCode: string;
  fullName: string;
  phone: string;
  email: string;
  address: string;
  wardName: string;
  districtName: string;
  city: string;
  note: string;
  items: CartItemInput[];
  subtotal: number;
  shippingFee: number;
  total: number;
  paymentMethod: PaymentMethod;
  paypalAmountUsd?: number;
  currency: "VND" | "USD";
  exchangeRate: number | null;
  locale: "vi" | "en";
  viewOrderUrl: string;
};

function fullAddress(o: NewOrderEmailFields): string {
  return [o.address, o.wardName, o.districtName, o.city].filter(Boolean).join(", ");
}

const PAYMENT_LABELS = {
  cod: "Cash on delivery (COD)",
  transfer: "Bank transfer (paid via PayOS)",
  paypal: "PayPal",
} satisfies Record<PaymentMethod, string>;

// Show a USD equivalent using the rate saved with the order when available.
function formatAmount(o: NewOrderEmailFields, amountVnd: number): string {
  if (!o.exchangeRate) return formatVnd(amountVnd);
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amountVnd / o.exchangeRate);
}

function adminExchangeNote(o: NewOrderEmailFields): string {
  if (!o.exchangeRate) return "";
  const rate = `Exchange rate: 1 USD = ${formatVnd(o.exchangeRate)}.`;
  return o.paypalAmountUsd === undefined
    ? `${rate} Amounts below are shown in USD. The order total is payable in VND.`
    : `${rate} PayPal charged ${formatPayPalUsd(o.paypalAmountUsd, "en")}.`;
}

function newOrderEmailHtml(o: NewOrderEmailFields) {
  const itemRows = o.items
    .map(
      (i) =>
        `<p style="color:#444; line-height:1.6; margin:4px 0;">${i.name} × ${i.qty} — ${formatAmount(o, i.price * i.qty)}</p>`,
    )
    .join("");

  return emailLayout(`
    <h2 style="margin:0 0 12px; font-size: 20px;">New order: ${o.orderCode}</h2>
    <p style="color:#444; line-height:1.6;"><strong>Customer:</strong> ${o.fullName}</p>
    <p style="color:#444; line-height:1.6;"><strong>Phone:</strong> ${o.phone}</p>
    <p style="color:#444; line-height:1.6;"><strong>Email:</strong> ${o.email}</p>
    <p style="color:#444; line-height:1.6;"><strong>Address:</strong> ${fullAddress(o)}</p>
    ${o.note ? `<p style="color:#444; line-height:1.6;"><strong>Note:</strong> ${o.note}</p>` : ""}
    <p style="color:#444; line-height:1.6;"><strong>Payment:</strong> ${PAYMENT_LABELS[o.paymentMethod]}</p>
    ${o.exchangeRate ? `<p style="color:#444; line-height:1.6;">${adminExchangeNote(o)}</p>` : ""}
    <hr style="border:none; border-top:1px solid #eee; margin:20px 0;" />
    ${itemRows}
    <p style="color:#444; line-height:1.6; margin-top:16px;">Subtotal: ${formatAmount(o, o.subtotal)}</p>
    <p style="color:#444; line-height:1.6;">Shipping: ${o.shippingFee === 0 ? "Free" : formatAmount(o, o.shippingFee)}</p>
    <p style="color:#0A0A0A; line-height:1.6; font-weight:700;">Total: ${formatAmount(o, o.total)}</p>
    ${emailButtonHtml(`mailto:${o.email}`, "CONTACT CUSTOMER")}
  `);
}

function newOrderEmailText(o: NewOrderEmailFields) {
  const itemLines = o.items.map((i) => `${i.name} x${i.qty} - ${formatAmount(o, i.price * i.qty)}`).join("\n");
  return `New order: ${o.orderCode}\n\nCustomer: ${o.fullName}\nPhone: ${o.phone}\nEmail: ${o.email}\nAddress: ${fullAddress(o)}${
    o.note ? `\nNote: ${o.note}` : ""
  }\nPayment: ${PAYMENT_LABELS[o.paymentMethod]}${
    o.exchangeRate ? `\n${adminExchangeNote(o)}` : ""
  }\n\n${itemLines}\n\nSubtotal: ${formatAmount(o, o.subtotal)}\nShipping: ${
    o.shippingFee === 0 ? "Free" : formatAmount(o, o.shippingFee)
  }\nTotal: ${formatAmount(o, o.total)}`;
}

export async function sendNewOrderNotification(fields: NewOrderEmailFields) {
  if (!hasSmtpConfig()) return;

  try {
    const admin = createAdminClient();
    const { data: settings } = await admin.from("contact_settings").select("recipient_email").eq("id", 1).single();
    const recipientEmail = settings?.recipient_email;
    if (!recipientEmail) return;

    const transporter = getTransporter();
    await transporter.sendMail({
      from: `"VERITY GEAR" <${getMailFrom()}>`,
      to: recipientEmail,
      replyTo: fields.email,
      subject: `Đơn hàng mới: ${fields.orderCode}`,
      text: newOrderEmailText(fields),
      html: newOrderEmailHtml(fields),
    });
  } catch (err) {
    console.error("Failed to send new order notification email:", err);
  }
}

const CUSTOMER_TEXT = {
  vi: {
    subject: (code: string) => `Xác nhận đơn hàng ${code} — VERITY GEAR`,
    heading: (code: string) => `Cảm ơn bạn đã đặt hàng! Mã đơn hàng: ${code}`,
    intro: "Đơn hàng của bạn đã được ghi nhận. Dưới đây là chi tiết đơn hàng:",
    address: "Địa chỉ giao hàng",
    payment: "Phương thức thanh toán",
    paymentMethods: { cod: "Thanh toán khi nhận hàng (COD)", transfer: "Chuyển khoản ngân hàng (PayOS)", paypal: "PayPal" },
    paypalCharged: "Đã thanh toán qua PayPal",
    subtotal: "Tạm tính",
    shipping: "Vận chuyển",
    free: "Miễn phí",
    total: "Tổng cộng",
    viewOrder: "XEM ĐƠN HÀNG",
  },
  en: {
    subject: (code: string) => `Order confirmation ${code} — VERITY GEAR`,
    heading: (code: string) => `Thank you for your order! Order code: ${code}`,
    intro: "Your order has been received. Here are the details:",
    address: "Shipping address",
    payment: "Payment method",
    paymentMethods: { cod: "Cash on delivery (COD)", transfer: "Bank transfer (PayOS)", paypal: "PayPal" },
    paypalCharged: "Paid via PayPal",
    subtotal: "Subtotal",
    shipping: "Shipping",
    free: "Free",
    total: "Total",
    viewOrder: "VIEW ORDER",
  },
} as const;

function customerAmount(o: NewOrderEmailFields, amountVnd: number): string {
  return formatPrice(amountVnd, o.locale, o.exchangeRate ?? DEFAULT_USD_TO_VND);
}

function customerOrderEmailHtml(o: NewOrderEmailFields) {
  const tx = CUSTOMER_TEXT[o.locale];
  const itemRows = o.items
    .map(
      (i) =>
        `<p style="color:#444; line-height:1.6; margin:4px 0;">${i.name} × ${i.qty} — ${customerAmount(o, i.price * i.qty)}</p>`,
    )
    .join("");

  return emailLayout(`
    <h2 style="margin:0 0 12px; font-size: 20px;">${tx.heading(o.orderCode)}</h2>
    <p style="color:#444; line-height:1.6;">${tx.intro}</p>
    <p style="color:#444; line-height:1.6; margin-top:16px;"><strong>${tx.address}:</strong> ${o.fullName}, ${o.phone}, ${fullAddress(o)}</p>
    <p style="color:#444; line-height:1.6;"><strong>${tx.payment}:</strong> ${tx.paymentMethods[o.paymentMethod]}</p>
    <hr style="border:none; border-top:1px solid #eee; margin:20px 0;" />
    ${itemRows}
    <p style="color:#444; line-height:1.6; margin-top:16px;">${tx.subtotal}: ${customerAmount(o, o.subtotal)}</p>
    <p style="color:#444; line-height:1.6;">${tx.shipping}: ${o.shippingFee === 0 ? tx.free : customerAmount(o, o.shippingFee)}</p>
    <p style="color:#0A0A0A; line-height:1.6; font-weight:700;">${tx.total}: ${customerAmount(o, o.total)}</p>
    ${o.paypalAmountUsd !== undefined ? `<p>${tx.paypalCharged}: ${formatPayPalUsd(o.paypalAmountUsd, o.locale)}</p>` : ""}
    ${emailButtonHtml(o.viewOrderUrl, tx.viewOrder)}
  `);
}

function customerOrderEmailText(o: NewOrderEmailFields) {
  const tx = CUSTOMER_TEXT[o.locale];
  const itemLines = o.items.map((i) => `${i.name} x${i.qty} - ${customerAmount(o, i.price * i.qty)}`).join("\n");
  const paypalPaid = o.paypalAmountUsd === undefined ? "" : `\n${tx.paypalCharged}: ${formatPayPalUsd(o.paypalAmountUsd, o.locale)}`;
  return `${tx.heading(o.orderCode)}\n\n${tx.intro}\n\n${tx.address}: ${o.fullName}, ${o.phone}, ${fullAddress(o)}\n${tx.payment}: ${
    tx.paymentMethods[o.paymentMethod]
  }\n\n${itemLines}\n\n${tx.subtotal}: ${customerAmount(o, o.subtotal)}\n${tx.shipping}: ${
    o.shippingFee === 0 ? tx.free : customerAmount(o, o.shippingFee)
  }\n${tx.total}: ${customerAmount(o, o.total)}${paypalPaid}\n\n${tx.viewOrder}: ${o.viewOrderUrl}`;
}

export type PaidOrderRow = {
  order_code: string;
  full_name: string;
  phone: string;
  email: string;
  address: string;
  to_ward_name: string | null;
  to_district_name: string | null;
  city: string;
  note: string | null;
  subtotal: number;
  shipping_fee: number;
  total: number;
  currency: "USD" | "VND";
  exchange_rate: number | null;
  guest_token: string | null;
  order_items: { product_slug: string; product_name: string; product_image: string | null; price: number; qty: number }[];
};

export async function sendPaidOrderNotifications(order: PaidOrderRow, paymentMethod: "transfer" | "paypal", paypalAmountUsd?: number) {
  const locale = order.currency === "USD" ? "en" : "vi";
  const viewOrderUrl = new URL(absoluteUrl(locale, `/tai-khoan/don-hang/${order.order_code}`));
  if (order.guest_token) viewOrderUrl.searchParams.set("t", order.guest_token);

  const fields: NewOrderEmailFields = {
    orderCode: order.order_code,
    fullName: order.full_name,
    phone: order.phone,
    email: order.email,
    address: order.address,
    wardName: order.to_ward_name ?? "",
    districtName: order.to_district_name ?? "",
    city: order.city,
    note: order.note ?? "",
    items: (order.order_items ?? []).map((item) => ({
      slug: item.product_slug,
      name: item.product_name,
      image: item.product_image ?? "",
      price: item.price,
      qty: item.qty,
    })),
    subtotal: order.subtotal,
    shippingFee: order.shipping_fee,
    total: order.total,
    paymentMethod,
    paypalAmountUsd,
    currency: order.currency,
    exchangeRate: order.exchange_rate,
    locale,
    viewOrderUrl: viewOrderUrl.toString(),
  };

  await sendNewOrderNotification(fields);
  await sendCustomerOrderConfirmation(fields);
}

export async function sendCustomerOrderConfirmation(fields: NewOrderEmailFields) {
  if (!hasSmtpConfig()) return;
  if (!fields.email) return;

  try {
    const transporter = getTransporter();
    await transporter.sendMail({
      from: `"VERITY GEAR" <${getMailFrom()}>`,
      to: fields.email,
      subject: CUSTOMER_TEXT[fields.locale].subject(fields.orderCode),
      text: customerOrderEmailText(fields),
      html: customerOrderEmailHtml(fields),
    });
  } catch (err) {
    console.error("Failed to send customer order confirmation email:", err);
  }
}
