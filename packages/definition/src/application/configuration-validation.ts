import type { ConfigurationValidation } from "@factory/administration/api/configuration-validation";
import type { Problem } from "@factory/administration/api/types";
import type { LiveBindings } from "../api/live-bindings.ts";
import type { DefinitionVersion } from "../api/types.ts";
import { credentialsIn } from "../domain/rules.ts";
import type { KeptVersions } from "./kept-versions.ts";
import type { InstallationRepository } from "./ports.ts";

const reserved = (
  reference: string,
  version: DefinitionVersion,
  affected: readonly string[],
): Problem => ({
  code: "reserved-credential",
  path: null,
  line: null,
  message: `A Definição \`${version}\` cita \`${reference}\`, que passaria a ser da própria Factory.`,
  fix: `Use outro nome de arquivo na Configuração; ou aplique uma Definição sem \`${reference}\` e espere os Trabalhos da versão citada encerrarem.`,
  affected,
});

/** The Configuration cannot take a credential that an agent may still use. */
export function createConfigurationValidation({
  installation,
  load,
  liveBindings,
}: {
  readonly installation: InstallationRepository;
  readonly load: KeptVersions["load"];
  /** By the name of the module. */
  readonly liveBindings: Readonly<Record<string, LiveBindings>>;
}): ConfigurationValidation {
  /** The applied version and the bound ones, with the units of each one. */
  async function readUses() {
    const { applied } = installation.find();
    const uses = new Map<DefinitionVersion, readonly string[]>(
      applied ? [[applied.version, []]] : [],
    );
    for (const module of Object.values(liveBindings)) {
      for (const { version, uses: units } of (await module.current()).bindings) {
        uses.set(version, [...(uses.get(version) ?? []), ...units]);
      }
    }
    return uses;
  }

  return {
    async validate({ candidate, current }) {
      const added = candidate.references.filter((name) => !current?.references.includes(name));
      if (added.length === 0) return { kind: "compatible" };

      const problems: Problem[] = [];
      const damaged: string[] = [];
      for (const [version, units] of await readUses()) {
        const loaded = await load(version);
        if (loaded === undefined) {
          damaged.push(
            `A cópia da Definição \`${version}\` está estragada. Rode \`factory definition check ${version.slice(-40)}\` e tente de novo`,
          );
          continue;
        }
        const cited = credentialsIn(loaded.content).map(({ credential }) => credential);
        problems.push(
          ...added
            .filter((name) => cited.includes(name))
            .map((name) => reserved(name, version, units)),
        );
      }
      // What is already known to be wrong does not depend on what could not be read.
      if (problems.length > 0) return { kind: "incompatible", problems };
      if (damaged.length > 0) return { kind: "inconclusive", reason: damaged.join(". ") };
      return { kind: "compatible" };
    },
  };
}
