export function weight(size: number): number {
  if (size === 2) return 4;
  if (size === 3) return 9;
  if (size === 4) return 16;
  if (size === 5) return 25;
  if (size === 6) return 36;
  if (size === 7) return 49;
  if (size === 8) return 64;
  if (size === 9) return 81;
  if (size === 10) return 100;
  if (size === 11) return 121;
  if (size === 12) return 144;
  return 0;
}
