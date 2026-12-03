import Image from "next/image";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { Link } from "@/i18n/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatPayPalUsd, formatPrice } from "@/lib/format";
import { getExchangeRate } from "@/lib/exchangeRate";
import { localizedPath } from "@/lib/seo";
import type { OrderStatus } from "@/lib/types";

export const metadata = { title: "Chi tiết đơn hàng — VERITY GEAR", robots: { index: false, follow: false } };

export default async function OrderDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ t?: string }>;
}) {
  const { code } = await params;
  const { t: guestToken } = await searchParams;
  const locale = await getLocale();
  const t = await getTranslations("orderHistory");
  const tStatus = await getTranslations("orderStatus");
  const tAccount = await getTranslations("account");
  const supabase = await createClient();
  const currentRate = await getExchangeRate();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let order: any = null;

  if (typeof guestToken === "string" && guestToken) {
    const { data } = await createAdminClient()
      .from("orders")
      .select("*, order_items(*)")
      .eq("order_code", code)
      .eq("guest_token", guestToken)
      .is("user_id", null)
      .single();
    order = data;
  } else if (user) {
    const { data } = await supabase
      .from("orders")
      .select("*, order_items(*)")
      .eq("order_code", code)
      .eq("user_id", user.id)
      .single();
    order = data;
  } else {
    const next = localizedPath(locale, `/tai-khoan/don-hang/${code}`);
    redirect({ href: { pathname: "/dang-nhap", query: { next } }, locale });
    return;
  }

  if (!order) notFound();
  const isPayPal = order.payment_method === "paypal";
  const rate = isPayPal ? order.exchange_rate ?? currentRate : currentRate;

  const items: { product_slug: string; product_name: string; product_image: string | null; price: number; qty: number }[] =
    order.order_items ?? [];

  const formatDate = (value: string) => new Date(value).toLocaleDateString(locale === "en" ? "en-US" : "vi-VN");

  return (
    <section className="mx-auto max-w-3xl px-6 py-32">
      <div className="mb-8 flex flex-wrap items-center gap-2 text-[11px] font-medium uppercase tracking-[0.12em] text-ink">
        <Link href="/tai-khoan" className="transition-colors hover:text-ink">
          {tAccount("eyebrow")}
        </Link>
        <span>/</span>
        <Link href="/tai-khoan/don-hang" className="transition-colors hover:text-ink">
          {t("heading")}
        </Link>
        <span>/</span>
        <span className="text-ink">{order.order_code}</span>
      </div>

      <div className="mb-10 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.35em] text-ink">{tAccount("eyebrow")}</p>
          <h1 className="font-display text-3xl font-bold uppercase leading-tight sm:text-4xl">{order.order_code}</h1>
          <p className="mt-2 text-sm text-ink">{t("orderedOn", { date: formatDate(order.created_at) })}</p>
        </div>
        <span className="rounded-full border border-ink/15 px-4 py-2 text-xs font-semibold uppercase tracking-[0.08em]">
          {tStatus(order.status as OrderStatus)}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-10 sm:grid-cols-2">
        <div>
          <h2 className="mb-3 text-[13px] font-semibold uppercase tracking-[0.14em]">{t("shippingInfoHeading")}</h2>
          <div className="space-y-1 text-sm text-ink">
            <p className="font-medium text-ink">{order.full_name}</p>
            <p>{order.phone}</p>
            <p>{order.email}</p>
            <p>
              {order.address}, {order.city}
            </p>
            {order.note && <p className="mt-2 text-ink">{t("note", { note: order.note })}</p>}
          </div>
        </div>
        <div>
          <h2 className="mb-3 text-[13px] font-semibold uppercase tracking-[0.14em]">{t("paymentHeading")}</h2>
          <p className="text-sm text-ink">{isPayPal ? t("paypal") : order.payment_method === "cod" ? t("cod") : t("transfer")}</p>
          {(isPayPal || order.payment_method === "transfer") && (
            <p className="mt-1 text-sm text-ink/60">
              {order.payment_status === "paid"
                ? t("paymentPaid")
                : order.payment_status === "cancelled"
                  ? t("paymentCancelled")
                  : order.payment_status === "failed"
                    ? t("paymentFailed")
                    : t("paymentUnpaid")}
            </p>
          )}
          {isPayPal && order.payment_status === "paid" && order.paypal_amount_usd != null && (
            <p className="mt-1 text-sm text-ink/60">{formatPayPalUsd(order.paypal_amount_usd, locale)}</p>
          )}
        </div>
      </div>

      <div className="mt-10">
        <h2 className="mb-4 text-[13px] font-semibold uppercase tracking-[0.14em]">
          {t("productsHeading", { count: items.length })}
        </h2>
        <div className="flex flex-col gap-4 border border-ink/10 p-5">
          {items.map((item, i) => (
            <div key={i} className="flex items-center gap-4">
              <div className="relative h-16 w-14 shrink-0 overflow-hidden bg-ink/5">
                {item.product_image && (
                  <Image src={item.product_image} alt={item.product_name} fill sizes="60px" className="object-cover" />
                )}
              </div>
              <div className="flex-1">
                <p className="text-[13px] font-semibold uppercase tracking-wide">{item.product_name}</p>
                <p className="mt-1 text-xs text-ink">{t("qty", { count: item.qty })}</p>
              </div>
              <span className="text-sm font-semibold">{formatPrice(item.price * item.qty, locale, rate)}</span>
            </div>
          ))}
        </div>

        <div className="mt-6 flex flex-col gap-3 border-t border-ink/10 pt-6 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-ink">{t("subtotal")}</span>
            <span className="font-semibold">{formatPrice(order.subtotal, locale, rate)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-ink">{t("shippingLabel")}</span>
            <span className="font-semibold">
              {order.shipping_fee === 0 ? t("free") : formatPrice(order.shipping_fee, locale, rate)}
            </span>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between border-t border-ink/10 pt-6 text-base">
          <span className="font-semibold">{t("total")}</span>
          <span className="font-display text-xl font-bold">{formatPrice(order.total, locale, rate)}</span>
        </div>
      </div>
    </section>
  );
}
