export function formatVnd(value: number): string {
  return value.toLocaleString("vi-VN") + "₫";
}

// Locale-aware price display: VND amounts render as USD on the English
// locale (converted via the admin-configured rate), VND everywhere else.
export function formatPrice(amountVnd: number, locale: string, rate: number): string {
  if (locale === "en") {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amountVnd / rate);
  }
  return formatVnd(amountVnd);
}

export function toPayPalUsd(amountVnd: number, rate: number): number {
  return Math.round((amountVnd / rate) * 100) / 100;
}

export function formatPayPalUsd(amountUsd: number, locale: string): string {
  return new Intl.NumberFormat(locale === "en" ? "en-US" : "vi-VN", {
    style: "currency",
    currency: "USD",
    currencyDisplay: "code",
  }).format(amountUsd);
}

export function formatArticleDate(date: string, locale: string): string {
  return new Date(date).toLocaleDateString(locale === "en" ? "en-US" : "vi-VN", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}
