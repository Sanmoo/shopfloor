export type Epoch = {
  /** The Epoch of the Installation. In 0.1 it is always 1. */
  current(): Promise<{ readonly kind: "known"; readonly epoch: number }>;
};
