export const deadline = (start: string): string =>
  Temporal.Instant.from(start).add({ hours: 24 }).toString();
