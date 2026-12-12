const STRICT_DATE =
  /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

/**
 * True only for `YYYY-MM-DD` or a full ISO 8601 date-time with a timezone, and
 * only when the calendar date exists. `Date.parse` alone is too lenient: it
 * accepts strings like "1" (2001-01-01) and "2021-02-31".
 */
export function isStrictDateString(value: string): boolean {
  const match = STRICT_DATE.exec(value);
  if (!match) return false;
  const [, year, month, day] = match;
  const calendar = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (
    calendar.getUTCFullYear() !== Number(year) ||
    calendar.getUTCMonth() !== Number(month) - 1 ||
    calendar.getUTCDate() !== Number(day)
  ) {
    return false;
  }
  return !Number.isNaN(Date.parse(value));
}
