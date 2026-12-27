export type Series = { readonly steps: readonly number[]; readonly afterwards: number | null }; // seconds between one try and the next
export const delay = (series: Series, done: number): number | null =>
  series.steps[done] ?? series.afterwards;
export const effectCheck: Series = {
  steps: [10, 20, 30, 240, 300, ...Array<number>(25).fill(1800)],
  afterwards: null,
};
export const observation: Series = { steps: [60, 120, 240, 480, 900], afterwards: 900 };
export const internalFailure: Series = { steps: [1, 10, 60, 300, 900], afterwards: 900 };
export const urgent: Series = { steps: [1, 10, 60], afterwards: 60 };
