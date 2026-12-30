import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type {
  LizardProvider,
  SandboxProviders,
} from "@factory/administration/api/sandbox-providers";
import type { Image } from "../domain/image.ts";
import {
  awaitsCreation,
  concludeCreation,
  isOpen,
  type Resource,
  sendCreation,
  type Waiting,
} from "../domain/resource.ts";
import type { CredentialFiles } from "./credential-files.ts";
import type {
  ExecutionCapacityRepository,
  Repository,
  ResourceRepository,
} from "./repositories.ts";
import type { Access, SandboxProvider } from "./sandbox-provider.ts";

/** What the work loop runs. `mark`: what is pending. */
export type Operation = {
  readonly name: string;
  readonly mark: string;
  run(): Promise<void | { waitSeconds: number }>;
};
type Reached = { readonly provider: SandboxProvider; readonly access: Access };

const prefix = "resource/";
export const objectOf = (id: string): string => `${prefix}${id}`;

const accountProblems = {
  other: "other-account",
  refused: "key-refused",
  failed: "provider-silent",
} as const;

export function createResourceWork(deps: {
  readonly capacity: ExecutionCapacityRepository;
  readonly images: Repository<Image>;
  readonly resources: ResourceRepository;
  readonly credentialFiles: CredentialFiles;
  readonly operatingCondition: OperatingCondition;
  readonly sandboxProviders: SandboxProviders;
  /** By the type that the Configuration gives. */
  readonly providers: Readonly<Record<LizardProvider["type"], SandboxProvider>>;
  /** The mark of the Installation. */
  readonly mark: () => string;
  readonly now: () => string;
  readonly reportSilence: (resource: string, detail: string) => void;
}): { objects(): readonly string[]; plan(object: string): { readonly due: readonly Operation[] } } {
  const { capacity, images, resources, credentialFiles, operatingCondition } = deps;

  /** Why it waits, for who asks. */
  function note(id: string, waiting: Waiting | null): void {
    if (resources.find(id)!.waiting === waiting) return;
    resources.update(id, (current) => ({
      aggregate: { ...current, waiting },
      answer: { kind: "noted" },
    }));
  }

  function hold(id: string, waiting: Waiting) {
    note(id, waiting);
    return { waitSeconds: 60 };
  }

  /** The provider as the Configuration has it now, and its key, read for this act. */
  async function reach(name: string): Promise<Reached | "key-missing"> {
    const configured = await deps.sandboxProviders.current();
    const all = configured.kind === "configured" ? configured.providers : [];
    const found = all.find((provider) => provider.name === name);
    if (!found) throw new Error(`the provider ${name} has a sandbox, and is not configured`);
    const { type, project, region, size } = found;
    const key = await credentialFiles.key(found.key);
    if (key === null) return "key-missing";
    return { provider: deps.providers[type], access: { key, project, region, size } };
  }

  /** The same, with the proof that the key is of the account of the Configuration. Before everything that is sent. */
  async function reachAccount(name: string): Promise<Reached | Waiting> {
    const reached = await reach(name);
    if (typeof reached === "string") return reached;
    const account = await reached.provider.account(reached.access);
    if (account !== "reached") return accountProblems[account];
    // The team may have taken the key away, or changed it, while the provider answered.
    const after = await reach(name);
    if (typeof after === "string") return after;
    return after.access.key === reached.access.key ? reached : await reachAccount(name);
  }

  async function create(id: string) {
    const { provider: name, request } = resources.find(id)!;
    const reached = await reachAccount(name);
    if (typeof reached === "string") return hold(id, reached);
    const condition = await operatingCondition.check({ act: "start" });
    if (condition.kind === "withheld") return hold(id, "withheld");

    // From here until the request leaves nothing waits, and after the record nothing else may fail.
    const { provider, access } = reached;
    const { project, region } = access;
    const mark = deps.mark();
    const facts = {
      capacity: capacity.find(request.slot),
      image: images.find(request.image.image),
    };
    const creation = { at: deps.now(), project, region };
    const sending = resources.update(id, (current) => sendCreation(current, creation, facts));
    if (sending.kind === "not-sent") return undefined;
    const answer = await provider.create(access, {
      resource: id,
      mark,
      owner: request.owner,
      auxiliary: false,
      from: { snapshot: sending.snapshot },
    });

    // The instance may exist: the record of what was sent stays, and nothing is sent again.
    if (answer.kind === "unanswered") return undefined;
    resources.update(id, (current) => ({
      aggregate: concludeCreation(current, answer),
      answer: { kind: "concluded" },
    }));
    return answer.kind === "refused" && answer.cause === "limit" ? { waitSeconds: 60 } : undefined;
  }

  async function open(id: string, instance: string) {
    const again = { waitSeconds: 2 };
    const reached = await reach(resources.find(id)!.provider);
    if (typeof reached === "string") return hold(id, reached);
    note(id, null);
    const link = reached.provider.link(reached.access, instance, id, "installed");
    // If it already runs, nothing changes: this holds also after a fall.
    const started = await link.start();
    const answer = started.kind === "started" ? await link.hello() : started;
    if (answer.kind === "unreachable") deps.reportSilence(id, answer.detail);
    if (answer.kind !== "ready") return again;
    resources.update(id, (current) => ({
      aggregate: { ...current, isReady: true },
      answer: { kind: "opened" },
    }));
    return undefined;
  }

  function dueOf(resource: Resource): readonly Operation[] {
    const { id, request, instance, isReady } = resource;
    if (awaitsCreation(resource)) {
      return [{ name: "create", mark: request.id, run: () => create(id) }];
    }
    if (isOpen(resource) && instance !== null && !isReady) {
      return [{ name: "open", mark: instance, run: () => open(id, instance) }];
    }
    return [];
  }

  return {
    objects: () => resources.open().map(objectOf),
    plan: (object) => ({ due: dueOf(resources.find(object.slice(prefix.length))!) }),
  };
}
