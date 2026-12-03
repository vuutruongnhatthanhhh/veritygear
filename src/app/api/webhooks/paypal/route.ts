import { verifyPayPalWebhook } from "@/lib/paypal";
import { findPayPalOrder, settlePayPalOrder } from "@/lib/paypalPayment";

type PayPalEvent = {
  event_type?: string;
  resource?: { id?: string; supplementary_data?: { related_ids?: { order_id?: string } } };
};

export async function POST(request: Request) {
  let event: PayPalEvent | null;
  try {
    event = await request.json();
  } catch {
    return Response.json({ error: "invalid_input" }, { status: 400 });
  }
  if (!event || typeof event.event_type !== "string") return Response.json({ error: "invalid_input" }, { status: 400 });

  try {
    if (!(await verifyPayPalWebhook(event, request.headers))) {
      return Response.json({ error: "invalid_signature" }, { status: 401 });
    }

    const approved = event.event_type === "CHECKOUT.ORDER.APPROVED";
    const completed = event.event_type === "PAYMENT.CAPTURE.COMPLETED";
    const denied = event.event_type === "PAYMENT.CAPTURE.DENIED";
    if (!approved && !completed && !denied) return Response.json({ ok: true });

    const paypalId = approved ? event.resource?.id : event.resource?.supplementary_data?.related_ids?.order_id;
    if (typeof paypalId !== "string" || !paypalId) return Response.json({ error: "missing_order_id" }, { status: 400 });

    const order = await findPayPalOrder({ paypalId });
    if (order) {
      const status = await settlePayPalOrder(order, approved ? "capture" : "check");
      if ((completed && status !== "paid") || (denied && status === "unpaid")) {
        return Response.json({ error: "capture_not_reconciled" }, { status: 503 });
      }
    }
    return Response.json({ ok: true });
  } catch (error) {
    console.error("PayPal webhook could not confirm payment:", error);
    return Response.json({ error: "paypal_confirmation_failed" }, { status: 502 });
  }
}
