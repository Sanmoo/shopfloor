export type SandboxSituation = {
  /** What the records say now. */
  read(request: { readonly resource: string }): Promise<Situation>;
  /** Contact was lost: reads the instance now, for up to 30 s, and goes on reading alone while the answer is `verifying`. */
  verify(request: { readonly resource: string }): Promise<Situation>;
};
export type Situation =
  | { readonly kind: "alive" }
  /** Nothing proves that it stopped, nor that it runs. */
  | { readonly kind: "verifying" }
  /** Proved: it cannot act any more. */
  | { readonly kind: "ceased" };
