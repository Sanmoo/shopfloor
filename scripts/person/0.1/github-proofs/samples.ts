import { createSamples } from "../../samples.ts";

export const samples = createSamples();
export const { protect, clean, keep } = samples;

/** Also what nobody asked for: GitHub puts in a repository a `temp_clone_token` that reads it. */
export function protectTokensOf(body: unknown): void {
  JSON.stringify(body, (key, value: unknown) => {
    if (key.endsWith("token") && typeof value === "string" && value !== "") protect(value);
    return value;
  });
}
