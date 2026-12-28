import { randomInt } from "node:crypto";

const pick = (characters: string, size: number): string =>
  Array.from({ length: size }, () => characters[randomInt(characters.length)]).join("");
const digits = "0123456789";
const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const some = (size: number): string => pick(digits + letters, size);

/**
 * Of formats that GitHub lists with push protection, in the order in which to try them. Assembled only while it
 * runs: nothing in this repository may look like a credential.
 */
export const fakeCredentials: readonly { readonly format: string; readonly credential: string }[] =
  [
    {
      format: "Slack API Token",
      credential: ["xoxb", `1${pick(digits, 11)}`, `1${pick(digits, 12)}`, some(24)].join("-"),
    },
    { format: "SendGrid API Key", credential: ["SG", some(22), some(43)].join(".") },
    { format: "Stripe API Key", credential: ["sk", "live", `51${some(97)}`].join("_") },
  ];
