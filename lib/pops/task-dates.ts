import { z } from "zod";

// POps is a single-owner application. Treat dates as calendar days, not instants.
export const dateSchema = z.iso.date();
export const nullableDateSchema = dateSchema.nullable().optional();
export const OWNER_TIME_ZONE = "America/Los_Angeles";

export function ownerDay(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: OWNER_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return part("year") + "-" + part("month") + "-" + part("day");
}
export function dbDay(value: string): Date;
export function dbDay(value: string | null | undefined): Date | null | undefined;
export function dbDay(value: string | null | undefined) {
  return value == null ? value : new Date(value + "T00:00:00.000Z");
}
export function dayString(value: Date | null | undefined) {
  return value?.toISOString().slice(0, 10) ?? null;
}
export function addDays(day: string, count: number) {
  const date = dbDay(dateSchema.parse(day))!;
  date.setUTCDate(date.getUTCDate() + count);
  return dayString(date)!;
}
export function datesInOrder(start: string | null | undefined, due: string | null | undefined) {
  return !start || !due || start <= due;
}
export function monthBounds(month: string) {
  const first = dbDay(dateSchema.parse(month + "-01"))!;
  const last = new Date(first);
  last.setUTCMonth(last.getUTCMonth() + 1);
  last.setUTCDate(0);
  const previous = new Date(first); previous.setUTCMonth(previous.getUTCMonth() - 1);
  const next = new Date(first); next.setUTCMonth(next.getUTCMonth() + 1);
  return { first: dayString(first)!, last: dayString(last)!, previous: dayString(previous)!.slice(0, 7),
    next: dayString(next)!.slice(0, 7), offset: (first.getUTCDay() + 6) % 7,
    label: new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(first) };
}
