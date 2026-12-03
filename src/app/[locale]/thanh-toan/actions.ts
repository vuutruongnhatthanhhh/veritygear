"use server";

import { randomUUID } from "crypto";
import { headers } from "next/headers";
import { getLocale, getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ghnCalculateFee } from "@/lib/ghn";
import { getPayOS } from "@/lib/payos";
import { createPayPalOrder, isPayPalEnabled } from "@/lib/paypal";
import { paypalCancelUrl, paypalReturnUrl } from "@/lib/paypalPayment";
import { sendNewOrderNotification, sendCustomerOrderConfirmation } from "@/lib/orderNotification";
import { getExchangeRate } from "@/lib/exchangeRate";
import { toPayPalUsd } from "@/lib/format";
import { localizedPath } from "@/lib/seo";
import { MAX_QTY_PER_PRODUCT, type PaymentMethod } from "@/lib/types";

export type CheckoutState = {
  error?: string;
  orderCode?: string;
  paymentUrl?: string;
  paymentMethod?: PaymentMethod;
  guestToken?: string;
} | null;

const DEFAULT_FREE_SHIPPING_THRESHOLD = 1500000;
const DEFAULT_SHIPPING_FEE = 35000;

type CartItemInput = { slug: string; name: string; image: string; price: number; qty: number };

function parseItems(raw: string | null): CartItemInput[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((i) => i && typeof i === "object" && typeof i.slug === "string" && typeof i.qty === "number")
      .map((i) => ({
        slug: String(i.slug),
        name: String(i.name ?? ""),
        image: String(i.image ?? ""),
        price: Number(i.price) || 0,
        qty: Number(i.qty) || 0,
      }))
      .filter((i) => i.qty > 0);
  } catch {
    return [];
  }
}

async function siteOrigin(): Promise<string> {
  const h = await headers();
  const proto = h.get("x-forwarded-proto") ?? "https";
  const host = h.get("host");
  return `${proto}://${host}`;
}

export async function placeOrder(_prev: CheckoutState, formData: FormData): Promise<CheckoutState> {
  const supabase = await createClient();
  const locale = await getLocale();
  const t = await getTranslations("checkout");
  const payment = formData.get("payment");
  const paymentMethod: PaymentMethod = payment === "paypal" || payment === "transfer" ? payment : "cod";
  if (paymentMethod === "paypal" && !isPayPalEnabled()) return { error: t("paypalUnavailable") };
  if (paymentMethod === "paypal" && formData.get("terms") !== "on") return { error: t("termsRequired") };
  const currency: "VND" | "USD" = locale === "en" ? "USD" : "VND";
  // Always fetched (not just for USD-locale orders) so the admin
  // notification email can always show a USD equivalent alongside VND.
  const exchangeRate = await getExchangeRate();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const userId = user?.id ?? null;
  const guestToken = userId ? null : randomUUID();

  let items = parseItems(formData.get("items_json") as string | null);
  if (items.length === 0) return { error: t("emptyHeading") };

  const fullName = (formData.get("fullName") as string)?.trim();
  const phone = (formData.get("phone") as string)?.trim();
  const email = (formData.get("email") as string)?.trim();
  const address = (formData.get("address") as string)?.trim();
  const note = ((formData.get("note") as string) ?? "").trim();

  const toProvinceIdRaw = (formData.get("to_province_id") as string) || "";
  const toProvinceName = ((formData.get("to_province_name") as string) ?? "").trim();
  const toDistrictIdRaw = (formData.get("to_district_id") as string) || "";
  const toDistrictName = ((formData.get("to_district_name") as string) ?? "").trim();
  const toWardCode = ((formData.get("to_ward_code") as string) ?? "").trim();
  const toWardName = ((formData.get("to_ward_name") as string) ?? "").trim();

  const admin = createAdminClient();
  const { data: ghnSettings } = await admin.from("ghn_settings").select("*").eq("id", 1).single();
  const ghnEnabled = !!ghnSettings?.enabled;

  const city = ghnEnabled ? toProvinceName : ((formData.get("city") as string)?.trim() ?? "");

  if (!fullName || !phone || !email || !address || !city) {
    return { error: t("shippingRequired") };
  }
  if (ghnEnabled && (!toProvinceIdRaw || !toDistrictIdRaw || !toWardCode)) {
    return { error: t("shippingRegionRequired") };
  }

  const slugs = items.map((item) => item.slug);
  let paypalWeights: Map<string, number | null> | undefined;
  if (paymentMethod === "paypal") {
    if (new Set(slugs).size !== items.length || items.some((item) => !Number.isInteger(item.qty) || item.qty > MAX_QTY_PER_PRODUCT)) {
      return { error: t("paypalCartInvalid") };
    }
    const stockColumn = locale === "en" ? "is_out_of_stock_global" : "is_out_of_stock_vn";
    const { data: products, error } = await admin
      .from("products")
      .select("slug, name, price, image_url, weight_grams")
      .in("slug", slugs)
      .eq("is_active", true)
      .eq(stockColumn, false);
    if (error) {
      console.error("Failed to load products for PayPal checkout:", error);
      return { error: t("paypalUnavailable") };
    }
    if (products?.length !== items.length) return { error: t("paypalCartInvalid") };
    const productsBySlug = new Map(products.map((product) => [product.slug, product]));
    paypalWeights = new Map(products.map((product) => [product.slug, product.weight_grams]));
    items = items.map((item) => {
      const product = productsBySlug.get(item.slug)!;
      return { slug: product.slug, qty: item.qty, name: product.name, price: product.price, image: product.image_url ?? "" };
    });
  }

  const { data: settings } = await supabase
    .from("shipping_settings")
    .select("free_shipping_threshold, shipping_fee")
    .eq("id", 1)
    .single();
  const freeShippingThreshold = settings?.free_shipping_threshold ?? DEFAULT_FREE_SHIPPING_THRESHOLD;
  const baseShippingFee = settings?.shipping_fee ?? DEFAULT_SHIPPING_FEE;

  const subtotal = items.reduce((sum, i) => sum + i.price * i.qty, 0);

  let shippingFee = subtotal >= freeShippingThreshold ? 0 : baseShippingFee;
  let shippingProvider: "manual" | "ghn" = "manual";

  if (ghnEnabled && ghnSettings?.token && ghnSettings?.shop_id) {
    try {
      let weightBySlug = paypalWeights;
      if (!weightBySlug) {
        const { data: products } = await admin.from("products").select("slug, weight_grams").in("slug", slugs);
        weightBySlug = new Map((products ?? []).map((product) => [product.slug, product.weight_grams]));
      }
      const totalWeight = items.reduce((sum, i) => sum + (weightBySlug.get(i.slug) ?? 500) * i.qty, 0);

      shippingFee = await ghnCalculateFee(
        { token: ghnSettings.token, shopId: ghnSettings.shop_id },
        {
          serviceTypeId: ghnSettings.service_type_id,
          toDistrictId: parseInt(toDistrictIdRaw),
          toWardCode,
          weightGrams: totalWeight,
        },
      );
      shippingProvider = "ghn";
    } catch (err) {
      console.error("GHN fee calculation failed, falling back to flat fee:", err);
    }
  }

  const total = subtotal + shippingFee;
  const paypalAmountUsd = paymentMethod === "paypal" ? toPayPalUsd(total, exchangeRate) : null;
  if (paypalAmountUsd !== null && (!Number.isFinite(paypalAmountUsd) || paypalAmountUsd <= 0)) {
    return { error: t("paypalUnavailable") };
  }

  // Guest orders are inserted via the service-role client instead of the
  // session-bound one — Postgres re-reads the row under RLS to satisfy
  // `.select()` after an insert, and there's deliberately no anon SELECT
  // policy on `orders` (order_code is guessable; an anon SELECT policy would
  // let anyone enumerate every guest order's personal details). PayPal
  // orders also use the service role to protect payment fields and items.
  const dbClient = userId && paymentMethod !== "paypal" ? supabase : admin;

  const { data: order, error: orderError } = await dbClient
    .from("orders")
    .insert({
      user_id: userId,
      guest_token: guestToken,
      full_name: fullName,
      phone,
      email,
      address,
      city,
      note,
      payment_method: paymentMethod,
      ...(paypalAmountUsd !== null ? { paypal_amount_usd: paypalAmountUsd } : {}),
      subtotal,
      shipping_fee: shippingFee,
      total,
      currency,
      exchange_rate: exchangeRate,
      to_province_id: toProvinceIdRaw ? parseInt(toProvinceIdRaw) : null,
      to_province_name: toProvinceName || null,
      to_district_id: toDistrictIdRaw ? parseInt(toDistrictIdRaw) : null,
      to_district_name: toDistrictName || null,
      to_ward_code: toWardCode || null,
      to_ward_name: toWardName || null,
      shipping_provider: shippingProvider,
    })
    .select("id, order_code")
    .single();

  if (orderError || !order) {
    if (paymentMethod !== "paypal") return { error: orderError?.message ?? "Không thể tạo đơn hàng" };
    console.error("Failed to save PayPal order:", orderError);
    return { error: t("paypalUnavailable") };
  }

  const { error: itemsError } = await dbClient.from("order_items").insert(
    items.map((i) => ({
      order_id: order.id,
      product_slug: i.slug,
      product_name: i.name,
      product_image: i.image,
      price: i.price,
      qty: i.qty,
    })),
  );

  if (itemsError) {
    if (paymentMethod !== "paypal") return { error: itemsError.message };
    console.error("Failed to save PayPal order items:", itemsError);
    await admin.from("orders").delete().eq("id", order.id);
    return { error: t("paypalUnavailable") };
  }

  if (paypalAmountUsd !== null) {
    try {
      const payment = await createPayPalOrder({
        orderCode: order.order_code,
        usdAmount: paypalAmountUsd,
        locale,
        returnUrl: paypalReturnUrl(order.order_code, locale, guestToken).toString(),
        cancelUrl: paypalCancelUrl(order.order_code, locale, guestToken).toString(),
      });
      const { error } = await admin.from("orders").update({ paypal_order_id: payment.id }).eq("id", order.id).select("id").single();
      if (error) throw error;

      return { paymentMethod: "paypal", paymentUrl: payment.approvalUrl, orderCode: order.order_code, guestToken: guestToken ?? undefined };
    } catch (error) {
      console.error("Failed to create PayPal checkout:", error);
      const { error: cleanupError } = await admin.from("orders")
        .delete()
        .eq("id", order.id)
        .eq("payment_status", "unpaid");
      if (cleanupError) console.error("Failed to remove unfinished PayPal checkout:", cleanupError);
      return { error: t("paypalUnavailable") };
    }
  }

  const origin = await siteOrigin();
  const viewOrderPath = `${localizedPath(locale, `/tai-khoan/don-hang/${order.order_code}`)}${
    guestToken ? `?t=${guestToken}` : ""
  }`;
  const viewOrderUrl = `${origin}${viewOrderPath}`;

  const emailFields = {
    orderCode: order.order_code,
    fullName,
    phone,
    email,
    address,
    wardName: toWardName,
    districtName: toDistrictName,
    city,
    note,
    items,
    subtotal,
    shippingFee,
    total,
    paymentMethod,
    currency,
    exchangeRate,
    locale: locale === "en" ? ("en" as const) : ("vi" as const),
    viewOrderUrl,
  };

  if (paymentMethod === "cod") {
    await sendNewOrderNotification(emailFields);
    await sendCustomerOrderConfirmation(emailFields);
    return { orderCode: order.order_code, guestToken: guestToken ?? undefined };
  }

  // Bank transfer: hold off on both notification emails until PayOS confirms
  // payment via webhook — sending them now would mean unpaid orders get
  // treated the same as confirmed ones.
  try {
    const resultPath = `${localizedPath(locale, "/thanh-toan/ket-qua")}?oc=${order.order_code}${
      guestToken ? `&t=${guestToken}` : ""
    }`;
    const paymentLink = await getPayOS().paymentRequests.create({
      orderCode: order.id,
      amount: total,
      description: `DH ${order.order_code}`.slice(0, 25),
      items: items.map((i) => ({ name: i.name, quantity: i.qty, price: i.price })),
      // Use "oc" (not "orderCode") — PayOS appends its own `orderCode` query
      // param (its numeric code, i.e. order.id) to this URL on redirect,
      // which would silently clobber ours (the human-readable order_code)
      // if we used the same key name.
      returnUrl: `${origin}${resultPath}`,
      cancelUrl: `${origin}${resultPath}`,
    });
    return { paymentUrl: paymentLink.checkoutUrl, orderCode: order.order_code, guestToken: guestToken ?? undefined };
  } catch (err) {
    console.error("Failed to create PayOS payment link:", err);
    await admin.from("orders").delete().eq("id", order.id);
    return { error: "Không thể tạo link thanh toán chuyển khoản. Vui lòng thử lại hoặc chọn COD." };
  }
}
