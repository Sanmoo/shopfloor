import { expect, test } from "vitest";
import { endOfText } from "../../src/adapters/end-of-text.ts";

const bytesOf = (text: string) => Buffer.byteLength(text);

test.each([
  { what: "nothing", pieces: ["", ""], end: "" },
  { what: "two outputs", pieces: ["step 4\n", "it failed"], end: "step 4\nit failed" },
  {
    what: "one character that the limit cuts",
    pieces: ["á".repeat(10_000), "."],
    end: `${"á".repeat(8191)}.`,
  },
])("the last 16 KiB of $what", ({ pieces, end }) => {
  expect(endOfText(...pieces.map((piece) => Buffer.from(piece)))).toBe(end);
});

test("bytes that are not of a text do not make it longer", () => {
  const end = endOfText(new Uint8Array(16 * 1024).fill(0xff));
  expect(bytesOf(end)).toBeGreaterThan(16_380);
  expect(bytesOf(end)).toBeLessThanOrEqual(16 * 1024);
});
