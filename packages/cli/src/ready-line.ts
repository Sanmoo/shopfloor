/** An argument, as the shell reads it back. */
export function quoted(value: string): string {
  // The shell would read an empty argument, `=` at the beginning, and any other character, in its own way: with `extendedglob`, zsh
  // takes the `#` of a ticket for a pattern.
  const isPlain = /^(?!=)[A-Za-z0-9_./:@%+=,-]+$/;
  return isPlain.test(value) ? value : `'${value.replaceAll("'", String.raw`'\''`)}'`;
}

/** The arguments of a line that the team copies and runs. */
export function argumentsOf(values: readonly string[]): string {
  const written = values.map(quoted);
  const first = values.findIndex((value) => value.startsWith("-"));
  if (first >= 0) written.splice(first, 0, "--");
  return written.join(" ");
}

/** What another Release is called by. With the whole path, it runs from any folder. */
export const programOf = (root: string, release: string) =>
  argumentsOf([`${root}/releases/${release}/factory.mjs`]);
