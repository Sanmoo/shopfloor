import { expect, test } from "vitest";
import { argumentsOf } from "../src/ready-line.ts";

// `queries` has the original of this function, and the same examples.
test.for([
  {
    values: ["acme/app", "w2", "a@b:c%d+e=f,g-h_i.txt"],
    line: "acme/app w2 a@b:c%d+e=f,g-h_i.txt",
  },
  { values: ["acme/app#41"], line: "acme/app#41" },
  { values: ["#41", "=x"], line: "'#41' '=x'" },
  { values: ["two words", "$HOME", "ação", ""], line: "'two words' '$HOME' 'ação' ''" },
  { values: ["it's"], line: String.raw`'it'\''s'` },
  { values: ["5b0c", "export", "-session.jsonl"], line: "5b0c export -- -session.jsonl" },
  { values: ["-a b", "-c"], line: "-- '-a b' -c" },
  { values: [], line: "" },
])("$values is written as «$line»", ({ values, line }) => {
  expect(argumentsOf(values)).toBe(line);
});
