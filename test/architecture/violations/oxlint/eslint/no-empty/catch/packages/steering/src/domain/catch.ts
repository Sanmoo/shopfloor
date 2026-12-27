export function isUrl(text: string): boolean {
  try {
    decodeURIComponent(text);
    return true;
  } catch {}
  return false;
}
