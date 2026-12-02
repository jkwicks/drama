export function monthYearToDate(month: number, year: number): Date {
  return new Date(year, month - 1, 1);
}

/**
 * Formats a TMDB "YYYY-MM-DD" first_air_date for display. Parsed as local
 * (not UTC) midnight so the date doesn't shift a day back in negative-UTC
 * timezones.
 */
export function formatEstimatedDate(isoDate: string | null): string | null {
  if (!isoDate) return null;
  const date = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}
