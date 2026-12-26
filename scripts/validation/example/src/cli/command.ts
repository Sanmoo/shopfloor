export function commandName(args: readonly string[]): string {
  return args[0] ?? "help";
}
