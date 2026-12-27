export type Failure = {
  /** The test, as `<file> > <names>`, the file or the process. */
  readonly where: string;
  readonly reason: string;
};

/** Writes each one. With any, this process exits with 1. */
export function report(failures: readonly Failure[]): void {
  for (const { where, reason } of failures) {
    // Inside its item of the list, whatever the text has.
    console.log(`- ${where}: ${reason.replaceAll("\n", "\n  ")}`);
  }
  if (failures.length > 0) process.exitCode = 1;
}
