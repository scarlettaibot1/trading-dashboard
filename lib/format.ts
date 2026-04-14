import { format, parseISO } from "date-fns";
import { toZonedTime } from "date-fns-tz";

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(value);
}

export function formatCurrencyPrecise(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatPnl(value: number): string {
  const formatted = formatCurrency(Math.abs(value));
  return value >= 0 ? `+${formatted}` : `-${formatted}`;
}

export function formatPercent(value: number): string {
  return `${value >= 0 ? "+" : ""}${value.toFixed(1)}%`;
}

export function formatDate(isoString: string): string {
  return format(parseISO(isoString), "MMM d, yyyy");
}

export function formatTime(isoString: string): string {
  const pt = toZonedTime(parseISO(isoString), "America/Los_Angeles");
  return format(pt, "h:mm a");
}

export function formatShortDate(dateStr: string): string {
  return format(parseISO(dateStr), "MM/dd");
}
