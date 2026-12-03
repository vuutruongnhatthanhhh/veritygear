import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { Link } from "@/i18n/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { localizedPath } from "@/lib/seo";
import { paypalReturnUrl, verifyPayPalCancel } from "@/lib/paypalPayment";
import { PayPalCheckoutSuccess } from "@/components/checkout/PayPalCheckoutSuccess";

export const metadata = { title: "Kết quả thanh toán — VERITY GEAR", robots: { index: false, follow: false } };

export default async function CheckoutResultPage({
  searchParams,
}: {
  // "oc" (not "orderCode") — PayOS appends its own `orderCode` param (a
  // different value, its numeric code) to this URL on redirect, which would
  // collide with and overwrite a same-named param of ours.
  searchParams: Promise<{ oc?: string; cancel?: string; t?: string; retry?: string; token?: string }>;
}) {
  const { oc, cancel, t: token, retry, token: paypalId } = await searchParams;
  const guestToken = typeof token === "string" ? token : undefined;
  const locale = await getLocale();
  const t = await getTranslations("checkout");

  if (typeof oc !== "string" || !oc) notFound();

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  let order: { order_code: string; payment_status: string; payment_method: string } | null = null;

  if (guestToken) {
    const { data } = await createAdminClient()
      .from("orders")
      .select("order_code, payment_status, payment_method")
      .eq("order_code", oc)
      .eq("guest_token", guestToken)
      .is("user_id", null)
      .single();
    order = data;
  } else if (user) {
    const { data } = await supabase
      .from("orders")
      .select("order_code, payment_status, payment_method")
      .eq("order_code", oc)
      .eq("user_id", user.id)
      .single();
    order = data;
  } else {
    const next = `${localizedPath(locale, "/thanh-toan/ket-qua")}?oc=${oc}`;
    redirect({ href: { pathname: "/dang-nhap", query: { next } }, locale });
    return;
  }

  if (!order) notFound();

  const isPayPal = order.payment_method === "paypal";
  const isPaid = order.payment_status === "paid";
  if (isPaid && !isPayPal) {
    redirect({ href: "/tai-khoan/don-hang", locale });
    return;
  }

  const isFailed = isPayPal && order.payment_status === "failed";
  const isCancelled = !isPaid && !isFailed && (order.payment_status === "cancelled" || cancel === "true");
  const isIncomplete = isCancelled || isFailed;
  let paypalRetry: URL | undefined;
  const cancelSignature = typeof cancel === "string" && verifyPayPalCancel(order.order_code, cancel) ? cancel : undefined;
  const paypalToken = typeof paypalId === "string" && paypalId ? paypalId : undefined;
  if (isPayPal && retry === "paypal" && (paypalToken || cancelSignature)) {
    paypalRetry = paypalReturnUrl(order.order_code, locale, guestToken);
    if (paypalToken) paypalRetry.searchParams.set("token", paypalToken);
    if (cancelSignature) paypalRetry.searchParams.set("cancel", cancelSignature);
  }
  const refreshClass = "inline-flex h-13 items-center bg-ink px-8 text-[13px] font-semibold uppercase tracking-[0.14em] text-paper transition-transform hover:scale-[1.02]";
  const orderQuery = new URLSearchParams({ oc: order.order_code });
  if (guestToken) orderQuery.set("t", guestToken);
  const heading = isPaid ? "paypalPaidHeading" : isFailed ? "paypalFailedHeading"
    : isCancelled ? (isPayPal ? "paypalCancelledHeading" : "resultCancelledHeading") : "resultPendingHeading";
  const body = isPaid ? "paypalPaidBody" : isIncomplete
    ? (isPayPal ? "paypalCancelledBody" : "resultCancelledBody")
    : (isPayPal ? "paypalPendingBody" : "resultPendingBody");

  return (
    <div className="mx-auto flex max-w-[1600px] flex-col items-center px-6 py-32 text-center sm:px-10">
      {isPaid && <PayPalCheckoutSuccess orderCode={order.order_code} guestToken={guestToken} />}
      {!isPaid && !isFailed && (
        <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.35em] text-ink/40">
          {isCancelled ? t("resultCancelledEyebrow") : t("resultPendingEyebrow")}
        </p>
      )}
      <h1 className="font-display text-3xl font-bold uppercase leading-[1.05] sm:text-4xl">
        {t(heading)}
      </h1>
      <p className="mt-4 max-w-md text-[15px] leading-relaxed text-ink/60">
        {t.rich(body, {
          orderCode: order.order_code,
          code: (chunks) => <span className="font-semibold text-ink">{chunks}</span>,
        })}
      </p>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
        {!isPaid && !isIncomplete && (paypalRetry ? (
          <a href={paypalRetry.toString()} className={refreshClass}>{t("refresh")}</a>
        ) : (
          <a href={`${localizedPath(locale, "/thanh-toan/ket-qua")}?${orderQuery}`} className={refreshClass}>
            {t("refresh")}
          </a>
        ))}
        {isPayPal && isIncomplete && <Link href="/thanh-toan" className={refreshClass}>{t("backToCheckout")}</Link>}
        <Link
          href={
            guestToken
              ? { pathname: "/tai-khoan/don-hang/[code]", params: { code: order.order_code }, query: { t: guestToken } }
              : { pathname: "/tai-khoan/don-hang/[code]", params: { code: order.order_code } }
          }
          className="inline-flex h-13 items-center border border-ink/20 px-8 text-[13px] font-semibold uppercase tracking-[0.14em] text-ink transition-colors hover:border-ink"
        >
          {t("viewOrder")}
        </Link>
        <Link
          href="/"
          className="inline-flex h-13 items-center border border-ink/20 px-8 text-[13px] font-semibold uppercase tracking-[0.14em] text-ink transition-colors hover:border-ink"
        >
          {t("backHome")}
        </Link>
      </div>
    </div>
  );
}
