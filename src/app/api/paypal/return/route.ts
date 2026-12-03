import { NextRequest, NextResponse } from "next/server";
import { findPayPalOrder, settlePayPalOrder, verifyPayPalCancel } from "@/lib/paypalPayment";
import { absoluteUrl } from "@/lib/seo";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const locale = params.get("lang") === "en" ? "en" : "vi";
  const orderCode = params.get("oc");
  const paypalId = params.get("token");
  const guestToken = params.get("t");
  const cancellation = params.get("cancel");
  if (!orderCode || (cancellation ? !verifyPayPalCancel(orderCode, cancellation) : !paypalId)) {
    return new Response(null, { status: 404 });
  }

  const result = new URL(absoluteUrl(locale, "/thanh-toan/ket-qua"));
  result.searchParams.set("oc", orderCode);
  if (guestToken) result.searchParams.set("t", guestToken);

  let retry = false;
  try {
    const order = await findPayPalOrder(paypalId ? { paypalId } : { orderCode });
    if (!order || order.order_code !== orderCode) return new Response(null, { status: 404 });

    if (order.user_id) {
      const supabase = await createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (user?.id !== order.user_id) {
        // The webhook can complete an approved payment even if the session expired.
        return NextResponse.redirect(result);
      }
    } else if (!guestToken || guestToken !== order.guest_token) {
      return new Response(null, { status: 404 });
    }

    retry = await settlePayPalOrder(order, cancellation ? "cancel" : "capture") === "unpaid";
  } catch (error) {
    console.error("PayPal return could not confirm payment:", error);
    retry = true;
  }

  if (retry) {
    result.searchParams.set("retry", "paypal");
    if (paypalId) result.searchParams.set("token", paypalId);
    if (cancellation) result.searchParams.set("cancel", cancellation);
  }

  return NextResponse.redirect(result, { headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
