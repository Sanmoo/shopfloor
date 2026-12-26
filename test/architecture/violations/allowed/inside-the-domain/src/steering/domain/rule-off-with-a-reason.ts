// oxlint-disable-next-line eslint/no-control-regex -- a label may come with a control character
export const isClean = (label: string): boolean => !/[\x00-\x1f]/.test(label);
