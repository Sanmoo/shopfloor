export function priority(label: string): number {
  switch (label) {
    case "urgent":
      return 1;
    default:
      return 2;
  }
}
