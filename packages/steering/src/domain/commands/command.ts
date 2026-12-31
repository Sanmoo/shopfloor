/** `value`: whole minutes, or micro-dollars. */
export type Limit = { readonly limit: "minutes" | "cost"; readonly value: number };

/** What a command asks for. `notice`: 1, of `a1`. `cycle`: 1, of `w1`. `code`: of the list of what is lost, or null. */
export type Act =
  | { readonly type: "interrupt" | "resume" | "cancel" | "check" }
  | { readonly type: "limit"; readonly limit: Limit }
  | { readonly type: "resume-notice"; readonly notice: number; readonly limits: readonly Limit[] }
  | { readonly type: "limit-notice"; readonly notice: number; readonly limit: Limit }
  | { readonly type: "discard-notice"; readonly notice: number; readonly code: string | null }
  | { readonly type: "discard-work"; readonly cycle: number; readonly code: string | null };

type Values = {
  readonly notice: number;
  readonly cycle: number;
  readonly minutes: Limit;
  readonly cost: Limit;
  readonly code: string;
};

/** Every form that this Release has, with its act. The words of a command are only here: what reads and what writes one come from it. */
const acts = {
  interrupt: () => ({ type: "interrupt" }),
  resume: () => ({ type: "resume" }),
  cancel: () => ({ type: "cancel" }),
  check: () => ({ type: "check" }),
  "limit minutes <n>": ({ minutes }) => ({ type: "limit", limit: minutes }),
  "limit cost <n>": ({ cost }) => ({ type: "limit", limit: cost }),
  "aN resume": ({ notice }) => ({ type: "resume-notice", notice, limits: [] }),
  "aN resume minutes <n>": ({ notice, minutes }) => ({
    type: "resume-notice",
    notice,
    limits: [minutes],
  }),
  "aN resume cost <n>": ({ notice, cost }) => ({ type: "resume-notice", notice, limits: [cost] }),
  "aN resume minutes <n> cost <n>": ({ notice, minutes, cost }) => ({
    type: "resume-notice",
    notice,
    limits: [minutes, cost],
  }),
  "aN limit minutes <n>": ({ notice, minutes }) => ({
    type: "limit-notice",
    notice,
    limit: minutes,
  }),
  "aN limit cost <n>": ({ notice, cost }) => ({ type: "limit-notice", notice, limit: cost }),
  "aN discard": ({ notice }) => ({ type: "discard-notice", notice, code: null }),
  "aN discard <código>": ({ notice, code }) => ({ type: "discard-notice", notice, code }),
  "wN discard": ({ cycle }) => ({ type: "discard-work", cycle, code: null }),
  "wN discard <código>": ({ cycle, code }) => ({ type: "discard-work", cycle, code }),
} satisfies Record<string, (values: Values) => Act>;

export type Form = keyof typeof acts;
export const forms = Object.keys(acts) as readonly Form[];

/** A form as the Factory writes it: with the reference and the code, and `<n>` for the team to fill in. */
export type Written<F extends string = Form> = F extends `${infer Start}<código>`
  ? `${Written<Start>}${string}`
  : F extends `aN ${infer Rest}`
    ? `a${number} ${Rest}`
    : F extends `wN ${infer Rest}`
      ? `w${number} ${Rest}`
      : F;

const blanks = {
  aN: String.raw`a(?<notice>[1-9]\d{0,8})`,
  wN: String.raw`w(?<cycle>[1-9]\d{0,8})`,
  "minutes <n>": String.raw`minutes (?<minutes>\d+)`,
  "cost <n>": String.raw`cost (?<cost>\d+(?:[.,]\d{1,2})?)`,
  "<código>": "(?<code>[0-9a-f]{6})",
};
const patterns = forms.map((form) => {
  const filled = Object.entries(blanks).reduce<string>(
    (pattern, [blank, value]) => pattern.replace(blank, value),
    form,
  );
  return { form, pattern: new RegExp(`^${filled}$`) };
});

const ranges = {
  minutes: { least: 1, most: 100_000 },
  cost: { least: 10_000, most: 100_000_000_000 },
};
const isOutOfRange = ({ limit, value }: Limit): boolean =>
  value < ranges[limit].least || value > ranges[limit].most;

export type Reading =
  | { readonly kind: "read"; readonly act: Act }
  | { readonly kind: "malformed" }
  /** `form`: what the team wrote, with `<n>` in place of each value. */
  | {
      readonly kind: "out-of-range";
      readonly limit: Limit["limit"];
      readonly form: Written;
    };

/** `text`: what comes after `factory ticket <reference>`. Nothing in it is guessed. */
export function readCommand(text: string): Reading {
  const words = text.trim().toLowerCase().split(/\s+/).join(" ");
  // The two limits come in any order.
  const ordered = words.replace(/(cost \S+) (minutes \S+)/, "$2 $1");
  for (const { form, pattern } of patterns) {
    const found = pattern.exec(ordered);
    if (!found) continue;
    const { notice, cycle, minutes, cost, code } = found.groups ?? {};
    // What the form does not have is NaN here: it is never out of range, and its act does not use it.
    const values = {
      notice: Number(notice),
      cycle: Number(cycle),
      minutes: { limit: "minutes", value: Number(minutes) },
      cost: { limit: "cost", value: Math.round(Number(cost?.replace(",", ".")) * 1_000_000) },
      code: code!,
    } as const;
    const outside = [values.minutes, values.cost].find(isOutOfRange);
    if (!outside) return { kind: "read", act: acts[form](values) };
    const written = form.replace("aN", `a${notice}`) as Written;
    return { kind: "out-of-range", limit: outside.limit, form: written };
  }
  return { kind: "malformed" };
}
