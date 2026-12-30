import type { ConfigurationHold } from "@factory/administration/api/configuration-hold";
import type { ReservedReferences } from "@factory/administration/api/reserved-references";
import type { AccessGrants, GrantItem } from "../api/access-grants.ts";
import { answerTo, type Grant, isReference, register } from "../domain/grant.ts";
import type { CredentialFiles } from "./credential-files.ts";
import type { Repository } from "./repositories.ts";

export function createAccessGrants(deps: {
  readonly grants: Repository<Grant>;
  readonly credentialFiles: CredentialFiles;
  readonly configurationHold: ConfigurationHold;
  readonly reservedReferences: ReservedReferences;
}): AccessGrants {
  const { grants, credentialFiles, configurationHold, reservedReferences } = deps;

  /** Of the items whose file or folder exists and is private. */
  async function pathsOf(items: readonly GrantItem[]) {
    const paths: [name: string, path: string][] = [];
    for (const { name, reference } of items) {
      if (reference === null || !isReference(reference)) continue;
      const path = await credentialFiles.pathOf(reference);
      if (path !== null) paths.push([name, path]);
    }
    return Object.fromEntries(paths);
  }

  return {
    async grant({ id, owner, items, restrictions }) {
      // With one name, a server could get the credential of another.
      if (new Set(items.map(({ name }) => name)).size < items.length) {
        throw new Error(`two items of the grant ${id} have the same name`);
      }
      const request = { owner, items, restrictions };
      const paths = await pathsOf(items);
      // A new Configuration may take one of the references for the Factory at any time, but not in here.
      const { result } = await configurationHold.whileUnchanged(async () => {
        const configured = await reservedReferences.current();
        if (configured.kind === "not-configured") {
          throw new Error("an access was asked for, and there is no Configuration");
        }
        // From here on nothing waits. The same request, or its end, may have come in meanwhile.
        const known = grants.find(id);
        if (known) return answerTo(known, request);
        const { grant, answer } = register(request, { paths, reserved: configured.references });
        return grant ? grants.create(id, { aggregate: grant, answer }) : answer;
      });
      return result;
    },
    async end({ id }) {
      const answer = { kind: "ended" } as const;
      const known = grants.find(id);
      if (known === undefined) {
        return grants.create(id, { aggregate: { granted: null, isOpen: false }, answer });
      }
      if (!known.isOpen) return answer;
      return grants.update(id, (current) => ({
        aggregate: { ...current, isOpen: false },
        answer,
      }));
    },
  };
}
