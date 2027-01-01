import type { KnownChange } from "@factory/engineering/api/change-situation";
import type { PreservationRisk } from "@factory/engineering/api/preservation-risk";
import { commitShown } from "../domain/texts/parts.ts";
import type { Findings } from "../domain/work/evaluation.ts";

/** What of a Work was not saved, for each time that it could not be. */
export async function risksOf(
  { preservationRisk }: { readonly preservationRisk: PreservationRisk },
  unit: string,
  { episodes }: KnownChange,
): Promise<Findings["risks"]> {
  const risks: Findings["risks"][number][] = [];
  for (const { episode } of episodes) {
    const risk = await preservationRisk.read({ unit, episode });
    if (risk.kind !== "open") continue;
    const { cause, safePoint, dataMissing } = risk;
    const atRisk = risk.atRisk.map((commit) => ({ text: commitShown(commit) }));
    risks.push({ episode, cause, safePoint, atRisk, dataMissing });
  }
  return risks;
}
