/** `timeZone`: an IANA name, `UTC` or a fixed difference, as `-03:00`. '2026-12-26 07:00 -03:00'; in UTC, '2026-12-26 10:00 UTC'. */
export function showInstant(instant: string, timeZone: string): string {
  const local = Temporal.Instant.from(instant).toZonedDateTimeISO(timeZone);
  const text = local.toPlainDateTime().toString({ smallestUnit: "minute" }).replace("T", " ");
  return `${text} ${local.timeZoneId === "UTC" ? "UTC" : local.offset}`;
}
