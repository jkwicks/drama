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

/** A short relative time, e.g. "just now", "25m ago", "3h ago", "2d ago". */
export function formatTimeAgo(date: Date, now: Date = new Date()): string {
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/**
 * When the Library's Watching titles were last refreshed: the oldest airing
 * update among them, since that is the guarantee the background refresh
 * gives. "never" if one has never been refreshed; null with nothing Watching.
 */
export function watchingUpdatedLabel(
  dramas: { status: string; tmdbId: number | null; airingSyncedAt: Date | null }[],
  now: Date = new Date(),
): string | null {
  const watching = dramas.filter((d) => d.status === "WATCHING" && d.tmdbId !== null);
  if (!watching.length) return null;
  if (watching.some((d) => !d.airingSyncedAt)) return "Watching shows not updated yet";
  const oldest = Math.min(...watching.map((d) => d.airingSyncedAt!.getTime()));
  return `Watching shows updated ${formatTimeAgo(new Date(oldest), now)}`;
}

/** A date-only air date with its weekday, e.g. "Thu 5 Dec". */
export function formatAirDay(date: Date): string {
  return date.toLocaleDateString(DATE_LOCALE, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

/**
 * A viewing's dates for the History section (Phase 5.4), from date-only
 * values: "3 Jan – 2 Feb 2026", "3 Dec 2025 – 2 Feb 2026", "Started 3 Jan
 * 2026", "Finished 2 Feb 2026". Approximate dates show only month and year
 * ("~Mar 2024"). Null when neither date is known.
 */
export function formatViewingDates(startedAt: Date | null, finishedAt: Date | null, approximate = false): string | null {
  const full = (d: Date) => formatDateOnly(d);
  if (approximate) {
    const month = (d: Date) => `~${formatDateOnly(d, { month: "short", year: "numeric" })}`;
    if (startedAt && finishedAt && month(startedAt) !== month(finishedAt)) return `${month(startedAt)} – ${month(finishedAt)}`;
    const only = finishedAt ?? startedAt;
    return only ? month(only) : null;
  }
  if (startedAt && finishedAt) {
    if (startedAt.getTime() === finishedAt.getTime()) return full(finishedAt);
    const sameYear = startedAt.getUTCFullYear() === finishedAt.getUTCFullYear();
    return `${sameYear ? formatDateOnly(startedAt, { day: "numeric", month: "short" }) : full(startedAt)} – ${full(finishedAt)}`;
  }
  if (startedAt) return `Started ${full(startedAt)}`;
  if (finishedAt) return `Finished ${full(finishedAt)}`;
  return null;
}
