import type { AccessGrants, GrantItem, GrantRefusal } from "../api/access-grants.ts";

type GrantRequest = Omit<Parameters<AccessGrants["grant"]>[0], "id">;
type GrantAnswer = Awaited<ReturnType<AccessGrants["grant"]>>;
type Paths = Readonly<Record<string, string>>;
type Cause = GrantRefusal["cause"];

/** What an agent process may use, by reference and never by value. */
export type Grant = {
  /** null: it ended before it was granted. */
  readonly granted: { readonly request: GrantRequest; readonly paths: Paths } | null;
  readonly isOpen: boolean;
};

/** The name of a file or of a folder of `credentials/`, and never a path that leaves it. */
export const isReference = (value: string) => /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}$/.test(value);

/** As the team writes it in the lists of the Definition. */
const targetOf = ({ purpose, destination }: GrantItem) =>
  purpose === "mcp" ? `mcp:${destination}` : destination;

/** It is in every list. Without a list there is no restriction. */
export const isAllowed = (target: string, restrictions: readonly (readonly string[])[]) =>
  restrictions.every((list) => list.includes(target));

/** The answer to an identity that is already known. */
export function answerTo({ granted, isOpen }: Grant, request: GrantRequest): GrantAnswer {
  if (granted && JSON.stringify(granted.request) !== JSON.stringify(request)) {
    return { kind: "conflict" };
  }
  return granted && isOpen ? { kind: "granted", paths: granted.paths } : { kind: "ended" };
}

type Facts = {
  /** The credentials of the Factory itself. */
  readonly reserved: readonly string[];
  /** Of each item whose file or folder exists and is private. */
  readonly paths: Paths;
};

/** The first one, in the order of the checks. */
function causeOf(
  item: GrantItem,
  { restrictions }: GrantRequest,
  { reserved, paths }: Facts,
): Cause | null {
  const { name, purpose, reference } = item;
  if (reference === null ? purpose === "model" : !isReference(reference)) return "malformed";
  if (reference !== null && reserved.includes(reference)) return "reserved";
  if (!isAllowed(targetOf(item), restrictions)) return "destination-forbidden";
  return reference === null || Object.hasOwn(paths, name) ? null : "not-provisioned";
}

function textOf(cause: Cause, item: GrantItem): string {
  const { reference } = item;
  switch (cause) {
    case "malformed":
      return `A credencial de \`${targetOf(item)}\` não é o nome de um arquivo de \`credentials/\`.`;
    case "reserved":
      return `\`${reference}\` é uma credencial da própria Factory e não pode ir a um agente.`;
    case "destination-forbidden":
      return `O alvo não permite enviar dados a \`${targetOf(item)}\`.`;
    case "not-provisioned":
      return `\`credentials/${reference}\` falta ou não é privado.`;
  }
}

/** The answer to a new request. `grant`: what to record. Without it, nothing is granted. */
export function register(
  request: GrantRequest,
  facts: Facts,
): { readonly grant?: Grant; readonly answer: GrantAnswer } {
  const refused = request.items.flatMap((item) => {
    const cause = causeOf(item, request, facts);
    return cause ? [{ item, cause }] : [];
  });
  if (refused.length === 0) {
    const { paths } = facts;
    return {
      grant: { granted: { request, paths }, isOpen: true },
      answer: { kind: "granted", paths },
    };
  }
  const isOfProfile = refused.every(
    ({ item, cause }) => item.purpose === "model" && cause === "not-provisioned",
  );
  const refusals = refused.map(({ item, cause }) => ({
    name: item.name,
    cause,
    text: textOf(cause, item),
  }));
  return { answer: { kind: isOfProfile ? "next-profile" : "impeded", refusals } };
}
