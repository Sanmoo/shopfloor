export type Sandboxes = {
  create(): Promise<{ readonly kind: "created" }>;
};
