import { execFileSync } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const algorithm = "aes-256-gcm";
const nonceBytes = 12;
const tagBytes = 16;

/** Before anything else in the file comes the nonce, and at the end, the tag that proves that nobody changed it. */
export function encrypt(content: Uint8Array, key: string): Buffer {
  const nonce = randomBytes(nonceBytes);
  const cipher = createCipheriv(algorithm, Buffer.from(key, "base64"), nonce);
  return Buffer.concat([nonce, cipher.update(content), cipher.final(), cipher.getAuthTag()]);
}

/** Throws when the key is another one, or when the file was changed. */
export function decrypt(file: Buffer, key: string): Buffer {
  const nonce = file.subarray(0, nonceBytes);
  const options = { authTagLength: tagBytes };
  const decipher = createDecipheriv(algorithm, Buffer.from(key, "base64"), nonce, options);
  decipher.setAuthTag(file.subarray(-tagBytes));
  return Buffer.concat([decipher.update(file.subarray(nonceBytes, -tagBytes)), decipher.final()]);
}

export const pack = (
  folder: string,
  paths: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): Buffer => execFileSync("tar", ["-cz", "-C", folder, ...paths], { env, maxBuffer: Infinity });
