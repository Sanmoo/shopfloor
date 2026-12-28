import { gzipSync } from "node:zlib";
import { createSamples } from "../../samples.ts";
import type { Exchange } from "./http.ts";

export const samples = createSamples();

/** A bigger body goes compressed: a comment of GitHub takes 65 536 characters. */
const longestBody = 32 * 1024;

/** The account and the project, in the fields that nobody asked for, and the token of a Sandbox. */
const identity =
  /^(project|workspace|user|owner|account)(id|name|slug)$|^(createdBy|username)$|token$/i;

export function keepExchange(name: string, { request, response }: Exchange): void {
  JSON.stringify(response.body, (key, value: unknown) => {
    if (identity.test(key) && typeof value === "string" && value !== "")
      samples.protect(value, `[${key}]`);
    return value;
  });
  samples.keep(name, {
    request: { ...request, body: packed(name, request.body) },
    response: { ...response, body: packed(name, response.body) },
  });
}

/** Compressed only when the sample is written: a value that is known later could not be erased from it. */
const packed = (name: string, body: unknown) => ({ toJSON: () => pack(name, body) });

function pack(name: string, body: unknown): unknown {
  const text = JSON.stringify(body) ?? "";
  if (text.length <= longestBody) return body;
  // Clean before it is compressed: nothing would be recognized in it later.
  const cleaned = samples.clean(text);
  samples.expectClean(name, cleaned);
  return {
    compressed: "o JSON do corpo, em gzip e base64",
    characters: cleaned.length,
    content: gzipSync(cleaned).toString("base64"),
  };
}
