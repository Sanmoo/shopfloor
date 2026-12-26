import module from "node:module";

export const load = module.createRequire(import.meta.url);
