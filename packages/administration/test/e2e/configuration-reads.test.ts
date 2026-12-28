import type { TestContext } from "vitest";
import {
  harnessSettingsContractTests,
  harnessSettingsStandIn,
} from "../../api-test/harness-settings.ts";
import {
  pollingCadenceContractTests,
  pollingCadenceStandIn,
} from "../../api-test/polling-cadence.ts";
import {
  reservedReferencesContractTests,
  reservedReferencesStandIn,
} from "../../api-test/reserved-references.ts";
import {
  sandboxProvidersContractTests,
  sandboxProvidersStandIn,
} from "../../api-test/sandbox-providers.ts";
import { timeZoneContractTests, timeZoneStandIn } from "../../api-test/time-zone.ts";
import { trustSourceContractTests, trustSourceStandIn } from "../../api-test/trust-source.ts";
import type { Administration } from "../../src/module.ts";
import { example } from "../domain/example.ts";
import { administrationFor } from "./administration.ts";

/** `valuesOf`: what holds after the team writes it. */
function standInSetup<StandIn extends { values: unknown }, Written>(
  standIn: StandIn,
  valuesOf: (written: Written) => StandIn["values"],
) {
  return {
    open: async () => standIn,
    apply: async (written: Written) => void (standIn.values = valuesOf(written)),
    applyRefused: async () => undefined,
  };
}

/** `textOf`: the `config.yaml` with what the team writes. */
async function realSetup<Subject extends keyof Administration, Written>(
  t: TestContext,
  subject: Subject,
  textOf: (written: Written) => string,
) {
  const { write, apply, restart } = await administrationFor(t);
  const put = async (text: string) => {
    await write(text);
    await apply("ops");
  };
  return {
    open: async (): Promise<Administration[Subject]> => (await restart())[subject],
    apply: (written: Written) => put(textOf(written)),
    applyRefused: (written: Written) => put(`${textOf(written)}targets:\n`),
  };
}

const providersAt = example.indexOf("  - name");
/** With these providers. JSON is also YAML. */
const withProviders = (providers: readonly object[]) =>
  example.slice(0, providersAt) +
  providers.map((provider) => `  - ${JSON.stringify(provider)}\n`).join("");
/** With these keys at the end. */
const withKeys = (keys: object) =>
  example +
  Object.entries(keys)
    .map(([key, value]) => `${key}: ${String(value)}\n`)
    .join("");

harnessSettingsContractTests("stand-in", async () =>
  standInSetup(harnessSettingsStandIn(), (written) => ({
    piRetries: 5,
    simultaneousDelegations: 4,
    ...written,
  })),
);
harnessSettingsContractTests("real", (t) => realSetup(t, "harnessSettings", withKeys));

pollingCadenceContractTests("stand-in", async () =>
  standInSetup(pollingCadenceStandIn(), (written) => ({ seconds: 60, ...written })),
);
pollingCadenceContractTests("real", (t) =>
  realSetup(t, "pollingCadence", ({ seconds }) =>
    withKeys(seconds === undefined ? {} : { pollingSeconds: seconds }),
  ),
);

timeZoneContractTests("stand-in", async () =>
  standInSetup(timeZoneStandIn(), (written) => ({ timeZone: "UTC", ...written })),
);
timeZoneContractTests("real", (t) => realSetup(t, "timeZone", withKeys));

trustSourceContractTests("stand-in", async () => {
  let revision = 0;
  return standInSetup(trustSourceStandIn(), ({ source, branch }) => {
    revision += 1;
    return { revision, source, branch, apply: "explicit" as const };
  });
});
trustSourceContractTests("real", (t) =>
  realSetup(t, "trustSource", ({ source, branch }) =>
    example.replace("acme/factory-definition", source).replace("branch: main", `branch: ${branch}`),
  ),
);

reservedReferencesContractTests("stand-in", async () =>
  standInSetup(reservedReferencesStandIn(), ({ privateKey, providerKeys }) => ({
    references: [...new Set([privateKey, ...providerKeys])].sort(),
  })),
);
reservedReferencesContractTests("real", (t) =>
  realSetup(t, "reservedReferences", ({ privateKey, providerKeys }) =>
    withProviders(
      providerKeys.map((key, index) => ({
        name: `provider-${index}`,
        type: "lizard",
        capacity: index === 0 ? 1 : 0,
        key,
        project: "prj_123",
      })),
    ).replace("github-app.pem", privateKey),
  ),
);

const defaults = { region: "us-east-1", size: "small" } as const;
sandboxProvidersContractTests("stand-in", async () =>
  standInSetup(sandboxProvidersStandIn(), (written) => ({
    providers: written.map((provider) => ({ ...defaults, ...provider })),
  })),
);
sandboxProvidersContractTests("real", (t) => realSetup(t, "sandboxProviders", withProviders));
