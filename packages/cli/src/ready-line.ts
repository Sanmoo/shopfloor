/** The arguments of a line that the team copies and runs. */
export function argumentsOf(values: readonly string[]): string {
  // The shell would read an empty argument, `#` or `=` at the beginning, and any other character, in its own way.
  const isPlain = /^(?![#=])[A-Za-z0-9_./:@%+=,#-]+$/;
  const written = values.map((value) =>
    isPlain.test(value) ? value : `'${value.replaceAll("'", String.raw`'\''`)}'`,
  );
  const first = values.findIndex((value) => value.startsWith("-"));
  if (first >= 0) written.splice(first, 0, "--");
  return written.join(" ");
}

/** What another Release is called by. With the whole path, it runs from any folder. */
export const programOf = (root: string, release: string) =>
  argumentsOf([`${root}/releases/${release}/factory.mjs`]);
