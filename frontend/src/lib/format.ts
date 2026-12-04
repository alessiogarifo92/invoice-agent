// Display formatting. Amounts stay strings end to end: no float ever touches a total.

const DECIMAL = /^(-?)(\d+)(\.\d+)?$/;

export function formatMoney(amount: string | null, currency: string | null): string {
  if (amount === null) return "—";
  const match = DECIMAL.exec(amount.trim());
  const suffix = currency ? ` ${currency}` : "";
  if (!match) return `${amount}${suffix}`;
  const [, sign, whole, fraction = ""] = match;
  return `${sign}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${fraction}${suffix}`;
}

const DATE_TIME: Intl.DateTimeFormatOptions = {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
};

/**
 * A timestamp in the visitor's own time zone (#61), e.g. "17 Nov 2026, 10:12". `timeZone` is
 * for tests; the browser's zone otherwise, DST included. The ISO value stays in `<time datetime>`.
 */
export function formatDateTime(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", { ...DATE_TIME, timeZone }).format(date);
}

/** The next 00:00 UTC after `now`: when the demo's daily budget resets. */
export function nextUtcMidnight(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

function localDay(date: Date, timeZone: string | undefined): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

/**
 * A moment in the visitor's own time zone, relative to `now`: "01:00 your time",
 * "tomorrow at 01:00 your time" or "5 Dec, 01:00 your time". `timeZone` is for tests;
 * the browser's zone otherwise, so a DST change on that day is already accounted for.
 */
export function formatLocalTime(iso: string | Date, now: Date = new Date(), timeZone?: string): string {
  const date = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return String(iso);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
  const day = localDay(date, timeZone);
  if (day === localDay(now, timeZone)) return `${time} your time`;
  const tomorrow = new Date(now.getTime() + 24 * 3600_000);
  if (day === localDay(tomorrow, timeZone)) return `tomorrow at ${time} your time`;
  const dayMonth = new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short" }).format(date);
  return `${dayMonth}, ${time} your time`;
}

export function shortHash(hash: string | null): string {
  return hash ? hash.slice(0, 8) : "";
}

export function paragraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}
