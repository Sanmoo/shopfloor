const name = String.raw`[\w.-]+/[\w.-]+`;
/** Nine digits always fit in the number of the tracker. */
const number = String.raw`[1-9]\d{0,8}`;
const short = new RegExp(`^(${name})?#(${number})$`);
const address = new RegExp(`^https://github\\.com/(${name})/(?:issues|pull)/(${number})$`, "i");

/** As an agent writes it: `#12`, `owner/name#12` or the URL. `repository`: null when it does not say. */
export function referenceIn(
  text: string,
): { readonly repository: string | null; readonly number: number } | null {
  const found = short.exec(text) ?? address.exec(text);
  return found && { repository: found[1] ?? null, number: Number(found[2]) };
}
