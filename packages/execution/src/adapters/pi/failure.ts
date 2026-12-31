import type { AssistantMessage } from "@earendil-works/pi-ai";
import { isContextOverflow } from "@earendil-works/pi-ai/utils/overflow";
import { isRetryableAssistantError } from "@earendil-works/pi-ai/utils/retry";
import { textOf } from "@factory/shared/clock";
import type { FailureCategory, ProviderFailure } from "../../application/agent-port.ts";

/**
 * The subscription does not include what was asked, and only paying apart from it would: to wait for the quota brings nothing. The bridge calls
 * every 429 a quota, and says which window of it is over when there is one: `overage` is what is paid apart, and not a window.
 */
const asksForMore = (text: string) =>
  /(extra usage|usage credits) (is |are )?required|requires usage credits/i.test(text) ||
  /^Claude quota exceeded — rate limit( \(overage\).*?)?: .*(extra usage|usage credits|spend limit)/is.test(
    text,
  );

/** The first one that matches decides. */
const signals: readonly {
  readonly category: FailureCategory;
  readonly matches: (text: string, message: AssistantMessage) => boolean;
}[] = [
  { category: "request", matches: (_, message) => isContextOverflow(message) },
  { category: "credits", matches: asksForMore },
  { category: "quota", matches: (text) => text.startsWith("Claude quota exceeded") },
  { category: "credits", matches: (text) => /out of (extra usage|usage credits)/.test(text) },
  { category: "request", matches: (text) => /^API Error: (400|413|422)/.test(text) },
  { category: "transient", matches: (_, message) => isRetryableAssistantError(message) },
];

/** `message`: the last one of the turn, which ended in an error. */
export function classifyFailure(message: AssistantMessage, now: Temporal.Instant): ProviderFailure {
  const text = message.errorMessage ?? "";
  const category = signals.find(({ matches }) => matches(text, message))?.category ?? "unknown";
  return {
    category,
    text: text.slice(0, 500),
    resetsAt: category === "quota" ? resetsAt(text, now) : null,
  };
}

/** The bridge writes the hour of the machine. Claude Code writes the day after it, when it is more than a day away. */
function resetsAt(text: string, now: Temporal.Instant): string | null {
  const [, hour, minute, second, half] =
    /— resets (1[0-2]|[1-9]):([0-5]\d):([0-5]\d)\s([AP])M:/.exec(text) ?? [];
  if (hour === undefined) return null;
  const local = now.toZonedDateTimeISO(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const today = local.withPlainTime({
    hour: (Number(hour) % 12) + (half === "P" ? 12 : 0),
    minute: Number(minute),
    second: Number(second),
  });
  const next = Temporal.ZonedDateTime.compare(today, local) > 0 ? today : today.add({ days: 1 });
  const day = /· resets ([A-Z][a-z]{2} \d{1,2}),/.exec(text)?.[1];
  const onThatDay = Array.from({ length: 31 }, (_, days) => next.add({ days })).find(
    (each) => each.toLocaleString("en-US", { month: "short", day: "numeric" }) === day,
  );
  if (onThatDay) return textOf(onThatDay.toInstant());
  // It has just passed: the clocks differ, or the message is old. Tomorrow would be a wait of a day.
  if (next.subtract({ days: 1 }).until(local).total("hours") < 1) return null;
  return textOf(next.toInstant());
}
