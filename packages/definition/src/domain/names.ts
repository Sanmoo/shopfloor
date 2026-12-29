/** What the team reads about the form of a name. */
export const nameRule =
  "letras minúsculas, dígitos e `-`, começando por letra, com até 63 caracteres";

/** Of a component, a step, a profile, a target, a source or an MCP server. */
export const isName = (text: string): boolean => /^[a-z][a-z0-9-]{0,62}$/.test(text);

/** What the team declared with that name. `constructor` is a name too, and every object has one. */
export const declared = <T>(items: { readonly [name: string]: T }, name: string): T | undefined =>
  Object.hasOwn(items, name) ? items[name] : undefined;
