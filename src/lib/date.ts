/**
 * Date-only values (completion dates, air dates) are stored as UTC midnight
 * and always displayed in UTC, so the calendar date never shifts with the
 * time zone of the server or the browser.
 */

const DATE_LOCALE = "en-AU";

/** The first of a month, as a date-only value. */
export function monthYearToDate(month: number, year: number): Date {
  return new Date(Date.UTC(year, month - 1, 1));
}

/** Today's calendar date where this code runs (the Mac, for server actions), as a date-only value. */
export function todayDateOnly(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}

/** Today's local calendar date as "YYYY-MM-DD". */
export function localDateString(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Formats a date-only value. Always uses UTC, whatever `options` says. */
export function formatDateOnly(
  date: Date,
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" },
): string {
  return date.toLocaleDateString(DATE_LOCALE, { ...options, timeZone: "UTC" });
}

/** Formats a TMDB "YYYY-MM-DD" date, e.g. a first air date. */
export function formatEstimatedDate(isoDate: string | null): string | null {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return null;
  return formatDateOnly(date, { day: "numeric", month: "long", year: "numeric" });
}
