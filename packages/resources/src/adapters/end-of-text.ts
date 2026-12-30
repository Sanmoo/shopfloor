const maxBytes = 16 * 1024;

/** The last 16 KiB of a text of third parties, given in one piece or in several. */
export function endOfText(...pieces: readonly (string | Uint8Array)[]): string {
  // A byte that is not of a text becomes three.
  const text = Buffer.from(Buffer.concat(pieces.map((piece) => Buffer.from(piece))).toString());
  let start = Math.max(0, text.length - maxBytes);
  // Not in the middle of a character.
  while ((text[start]! & 0xc0) === 0x80) start += 1;
  return text.toString("utf8", start);
}
