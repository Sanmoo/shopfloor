import type { ConfigurationItem } from "../api/configuration-view.ts";
import type { ValidatedConfiguration } from "../api/configuration-validation.ts";
import type { SandboxProvider } from "../api/sandbox-providers.ts";
import { documentOf, leavesOf } from "./document.ts";

/** A Configuration that was accepted whole. It never changes: the team applies another one. `document`: as `documentOf` writes it. */
export type Revision = {
  readonly number: number;
  readonly at: string;
  readonly author: string;
  readonly document: string;
};

/** What holds for an optional field that the team did not write. The document stays without it. */
const defaults = {
  pollingSeconds: 60,
  piRetries: 5,
  simultaneousDelegations: 4,
  timeZone: "UTC",
};
const providerDefaults = { region: "us-east-1", size: "small" };

export const optionalFields = Object.keys({ ...defaults, ...providerDefaults });

/** What a document says, with the defaults. */
export type Settings = {
  readonly definition: {
    readonly repository: string;
    readonly branch: string;
    readonly apply: "explicit";
  };
  readonly githubApp: { readonly id: number; readonly privateKey: string };
  readonly sandboxProviders: readonly SandboxProvider[];
  readonly pollingSeconds: number;
  readonly piRetries: number;
  readonly simultaneousDelegations: number;
  readonly timeZone: string;
};

/** Only of an accepted document: nothing is checked again. */
export function settingsOf(document: string): Settings {
  const written = JSON.parse(document) as Settings;
  const sandboxProviders = written.sandboxProviders.map((provider) => ({
    ...providerDefaults,
    ...provider,
  }));
  return { ...defaults, ...written, sandboxProviders };
}

/** Each one once, in alphabetical order. */
export function referencesOf({ githubApp, sandboxProviders }: Settings): string[] {
  const cited = [githubApp.privateKey, ...sandboxProviders.map(({ key }) => key)];
  return [...new Set(cited)].sort();
}

export function validatedOf(document: string): ValidatedConfiguration {
  const settings = settingsOf(document);
  return { references: referencesOf(settings), sandboxProviders: settings.sandboxProviders };
}

/** Each field that holds, also the ones that nobody wrote. */
export function itemsOf(document: string): ConfigurationItem[] {
  const written = leavesOf(document);
  return [...leavesOf(documentOf(settingsOf(document)))].map(([path, value]) => ({
    path,
    value,
    isDefault: !written.has(path),
  }));
}
