// Imported before `main.ts`, it takes the place of `open.ts`: Pi takes long to load.
import { registerHooks } from "node:module";

registerHooks({
  resolve: (name, context, next) => next(name === "./open.ts" ? import.meta.url : name, context),
});

/** Tells when the channel opens, and leaves work that would go on. It ends by itself: a test that fails leaves nothing. */
export function openAgent(): void {
  process.send?.("opening");
  setTimeout(() => undefined, 15_000);
}
