export const millisecondsPerDay = 86_400_000;

export function parseCalendarDate(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) {
    return NaN;
  }

  const date = new Date(`${value}T00:00:00.000Z`);
  const timestamp = date.getTime();
  return Number.isFinite(timestamp) && date.toISOString().slice(0, 10) === value ? timestamp : NaN;
}
