import { SITE_URL } from "@/lib/seo";

type Money = { currency_code: string; value: string };
export type PayPalCapture = { id: string; status: string; amount: Money };
export type PayPalOrder = {
  id: string;
  status: string;
  links?: { href: string; rel: string }[];
  purchase_units?: {
    reference_id: string;
    amount?: Money;
    payments?: { captures?: PayPalCapture[] };
  }[];
};

function paypalConfig() {
  const clientId = process.env.PAYPAL_CLIENT_ID?.trim();
  const secret = process.env.PAYPAL_CLIENT_SECRET?.trim();
  const webhookId = process.env.PAYPAL_WEBHOOK_ID?.trim();
  const mode = process.env.PAYPAL_ENV ?? "sandbox";
  if (!clientId || !secret || (mode !== "sandbox" && mode !== "live")) return null;

  let site: URL;
  try {
    site = new URL(SITE_URL);
  } catch {
    return null;
  }
  if (site.protocol !== "http:" && site.protocol !== "https:") return null;
  if (mode === "live" && (!webhookId || site.protocol !== "https:")) return null;

  return {
    clientId,
    secret,
    webhookId,
    base: mode === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com",
  };
}

export function isPayPalEnabled(): boolean {
  return paypalConfig() !== null;
}

let accessToken: { value: string; expiresAt: number } | undefined;

async function getAccessToken(config: NonNullable<ReturnType<typeof paypalConfig>>) {
  if (accessToken && accessToken.expiresAt > Date.now()) return accessToken.value;

  const credentials = Buffer.from(`${config.clientId}:${config.secret}`).toString("base64");
  const response = await fetch(`${config.base}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${credentials}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`PayPal OAuth failed (${response.status})`);

  const data: { access_token: string; expires_in: number } = await response.json();
  accessToken = { value: data.access_token, expiresAt: Date.now() + (data.expires_in - 60) * 1000 };
  return accessToken.value;
}

export class PayPalApiError extends Error {
  constructor(public readonly status: number, public readonly issue?: string, debugId?: string) {
    super(`PayPal API failed (${status}${issue ? ` ${issue}` : ""}${debugId ? `, debug ID ${debugId}` : ""})`);
  }
}

async function paypalRequest<T>(path: string, body?: object, requestId?: string): Promise<T> {
  const config = paypalConfig();
  if (!config) throw new Error("PayPal is unavailable");

  const headers = new Headers({ Authorization: `Bearer ${await getAccessToken(config)}` });
  if (body) headers.set("Content-Type", "application/json");
  if (requestId) {
    headers.set("PayPal-Request-Id", requestId);
    headers.set("Prefer", "return=representation");
  }
  const response = await fetch(`${config.base}${path}`, {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    if (response.status === 401) accessToken = undefined;
    const error = await response.json().catch(() => null);
    throw new PayPalApiError(response.status, error?.details?.[0]?.issue, error?.debug_id);
  }
  return response.json();
}

export async function createPayPalOrder({ orderCode, usdAmount, locale, returnUrl, cancelUrl }: {
  orderCode: string;
  usdAmount: number;
  locale: string;
  returnUrl: string;
  cancelUrl: string;
}) {
  const order = await paypalRequest<PayPalOrder>("/v2/checkout/orders", {
    intent: "CAPTURE",
    purchase_units: [{
      reference_id: orderCode,
      amount: { currency_code: "USD", value: usdAmount.toFixed(2) },
    }],
    payment_source: {
      paypal: {
        experience_context: {
          brand_name: "VERITY GEAR",
          locale: locale === "en" ? "en-US" : "en-VN",
          shipping_preference: "NO_SHIPPING",
          user_action: "PAY_NOW",
          return_url: returnUrl,
          cancel_url: cancelUrl,
        },
      },
    },
  }, `veritygear-create-${orderCode}`);

  const approval = order.links?.find(({ rel }) => rel === "payer-action" || rel === "approve");
  if (!order.id || !approval) throw new Error("PayPal did not provide an approval link");
  return { id: order.id, approvalUrl: approval.href };
}

export function getPayPalOrder(id: string) {
  return paypalRequest<PayPalOrder>(`/v2/checkout/orders/${encodeURIComponent(id)}`);
}

export function capturePayPalOrder(id: string) {
  return paypalRequest<PayPalOrder>(`/v2/checkout/orders/${encodeURIComponent(id)}/capture`, {}, `veritygear-capture-${id}`);
}

export async function verifyPayPalWebhook(event: object, headers: Headers): Promise<boolean> {
  const webhookId = paypalConfig()?.webhookId;
  if (!webhookId) return false;

  const authAlgo = headers.get("paypal-auth-algo");
  const certUrl = headers.get("paypal-cert-url");
  const transmissionId = headers.get("paypal-transmission-id");
  const transmissionSig = headers.get("paypal-transmission-sig");
  const transmissionTime = headers.get("paypal-transmission-time");
  if (!authAlgo || !certUrl || !transmissionId || !transmissionSig || !transmissionTime) return false;

  const result = await paypalRequest<{ verification_status: string }>("/v1/notifications/verify-webhook-signature", {
    auth_algo: authAlgo,
    cert_url: certUrl,
    transmission_id: transmissionId,
    transmission_sig: transmissionSig,
    transmission_time: transmissionTime,
    webhook_id: webhookId,
    webhook_event: event,
  });
  return result.verification_status === "SUCCESS";
}
