/** `path`: from the folder that receives it, with `/`. `content` null: a folder, which comes before what is in it. */
export type TarEntry =
  | { readonly path: string; readonly content: null }
  | {
      readonly path: string;
      readonly content: Iterable<Uint8Array> | AsyncIterable<Uint8Array>;
      /** What `content` has. */
      readonly bytes: number;
      readonly isExecutable: boolean;
    };

const blockBytes = 512;
const maxNameBytes = 100;
/** What the eleven octal digits of a header hold. */
const maxHeaderBytes = 8 ** 11 - 1;

type Type = "file" | "folder" | "extended";
const flags = { file: "0", folder: "5", extended: "x" } as const;

function headerOf(type: Type, name: string, mode: number, bytes: number): Uint8Array {
  const header = Buffer.alloc(blockBytes);
  const octal = (value: number, digits: number) => value.toString(8).padStart(digits, "0");
  header.write(name, 0, maxNameBytes);
  header.write(octal(mode, 7), 100);
  header.write(octal(bytes, 11), 124);
  // The sum counts its own field as spaces.
  header.fill(" ", 148, 156);
  header.write(flags[type], 156);
  header.write("ustar\0" + "00", 257);
  const sum = header.reduce((total, byte) => total + byte, 0);
  header.write(`${octal(sum, 6)}\0`, 148);
  return header;
}

const padding = (bytes: number) => Buffer.alloc((blockBytes - (bytes % blockBytes)) % blockBytes);

/** Its length counts its own digits. */
function record(key: string, value: string | number): string {
  const rest = ` ${key}=${value}\n`;
  const bytes = Buffer.byteLength(rest);
  const digits = String(bytes + String(bytes).length).length;
  return `${bytes + digits}${rest}`;
}

/** Only what does not fit in the header needs more than it. */
function* describe(type: Type, path: string, mode: number, bytes: number): Generator<Uint8Array> {
  const isLarge = bytes > maxHeaderBytes;
  if (isLarge || Buffer.byteLength(path) > maxNameBytes) {
    const records = Buffer.from(record("path", path) + record("size", bytes));
    yield headerOf("extended", "extended", 0o644, records.length);
    yield records;
    yield padding(records.length);
  }
  yield headerOf(type, path, mode, isLarge ? 0 : bytes);
}

/** A tar in the format `pax`: folders with 0755, and files with 0755 or 0644. */
export async function* tar(
  entries: Iterable<TarEntry> | AsyncIterable<TarEntry>,
): AsyncGenerator<Uint8Array> {
  for await (const entry of entries) {
    const { path, content } = entry;
    if (content === null) {
      yield* describe("folder", path, 0o755, 0);
      continue;
    }
    const { bytes, isExecutable } = entry;
    yield* describe("file", path, isExecutable ? 0o755 : 0o644, bytes);
    let given = 0;
    for await (const chunk of content) {
      given += chunk.length;
      yield chunk;
    }
    // What comes after it would be read as content, or as a header.
    if (given !== bytes) throw new Error(`${path} changed while it was read`);
    yield padding(bytes);
  }
  yield Buffer.alloc(2 * blockBytes);
}
