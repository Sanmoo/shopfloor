import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { AssistantMessage, ImageContent, TextContent } from "@earendil-works/pi-ai";
import type { AgentHost } from "../../application/agent-port.ts";
import type { Hide } from "./secrets.ts";

type Content = readonly (TextContent | ImageContent)[];

const maxKeptBytes = 1_048_576;
const maxErrorLength = 10_000;
const maxLength = 49_000;
const startLength = 24_000;
const endLength = 24_500;

export const textOf = (content: Content | AssistantMessage["content"]) =>
  content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");

/** Pi writes a long output to a file of this machine, and tells the agent its path: there, the sandbox gets it. */
export async function moveLongOutputs(
  host: AgentHost,
  { call, content, folder, hide }: { call: string; content: Content; folder: string; hide: Hide },
): Promise<void> {
  const text = textOf(content);
  for (const name of await readdir(folder)) {
    const path = join(folder, name);
    // Only what this result mentions: another call may still be writing the others.
    if (!name.startsWith("pi-") || !text.includes(path)) continue;
    const output = await readFile(path);
    await rm(path);
    if (output.length > maxKeptBytes) continue;
    // Any byte is a character of `latin1`: what is not a token stays as it was.
    const hidden = Buffer.from(hide(output.toString("latin1")), "latin1");
    // If it fails, the agent does not find the file, and the result still says what matters.
    await host.writeFile({ call, path, content: hidden });
  }
}

/** Claude Code shows only 2 KB of a result that is longer than 50 000 characters, and 10 000 characters of an error. */
export function fitToBridge(content: Content, isError: boolean) {
  const text = textOf(content);
  const images = content.filter((block) => block.type === "image");
  return {
    content: text.length > maxLength ? [cut(text), ...images] : [...content],
    // The text already says that it failed.
    isError: isError && text.length <= maxErrorLength,
  };
}

function cut(text: string): TextContent {
  const left = text.length - startLength - endLength;
  const parts = [
    text.slice(0, startLength),
    `[... ${left} characters left out here ...]`,
    text.slice(-endLength),
  ];
  // A character of two halves may have lost one, and the provider would refuse the request.
  return { type: "text", text: parts.join("\n").toWellFormed() };
}
