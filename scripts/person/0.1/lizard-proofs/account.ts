import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { Lizard, LizardError, type Project, Sandbox, type SandboxInfo } from "@lizard-build/sdk";
import { messageOf } from "../../run-parts.ts";
import { watchHttp } from "./http.ts";
import { samples } from "./samples.ts";

/** By it the next execution finds what a dead one left: a Sandbox has it in a label, and a snapshot, in the name. */
export const mark = "lizard-proofs";

/** Always given to the SDK: otherwise a variable of the environment could take the key to another address. */
export const apiUrl = "https://lizard.build";

const projectName = "shopfloor-acceptance";
const snapshotPrefix = `factory-${mark}-`;

/** The life of a Sandbox if nobody deletes it, so that none of them costs for longer, whatever happens here. */
const lifetime = { timeoutMs: 60 * 60_000, onTimeout: "delete" } as const;

const leftovers = `
Pode ter sobrado algo na Lizard. Uma Sandbox se apaga sozinha em até 1 hora. Um snapshot, não: apague-o no painel, no
projeto ${projectName}.`;

/** Nothing runs in it. */
export const isOver = (status: string | undefined): boolean =>
  status === undefined || ["stopped", "failed", "error"].includes(status);

/** How long something may take to appear in the listings: the least that the spec accepts. */
const propagation = 5 * 60_000;

export interface Created {
  readonly sandbox: Sandbox;
  readonly labels: Readonly<Record<string, string>>;
}

export type Account = Awaited<ReturnType<typeof connect>>;

/** One kind of thing that costs while it exists. */
interface Kind {
  readonly name: string;
  /** What this execution or another one created and did not see disappear. */
  readonly known: Set<string>;
  /** Of them, the ones that a cleaning has already read as absent. */
  readonly absent: Set<string>;
  /** The marks of the creations without an answer: they may exist, and nobody knows with which identity. */
  readonly unanswered: Set<string>;
  /** Puts in `known` what the listing shows, and takes from `unanswered` what it finds. */
  readonly find: () => Promise<void>;
  /** Nothing when it is absent. */
  statusOf(id: string): Promise<string | undefined>;
  remove(id: string): Promise<unknown>;
}

export async function connect(key: string, signal: AbortSignal) {
  samples.protect(key);
  const http = watchHttp(signal);
  try {
    return await openAccount(key, signal, http);
  } catch (error) {
    http.close();
    throw error;
  }
}

async function openAccount(key: string, signal: AbortSignal, http: ReturnType<typeof watchHttp>) {
  const connection = { apiKey: key, apiUrl };
  const lizard = new Lizard(connection);
  const { id, username, email, avatarUrl, scopes = [] } = await lizard.whoami();
  const names = scopes.flatMap((s) => [s.id, s.name, s.workspaceId, s.workspaceName]);
  for (const value of [id, username, email, avatarUrl, ...names])
    if (value) samples.protect(value, "[account]");
  const ours = (projects: readonly Project[]) =>
    projects.filter(({ name }) => name === projectName);
  const [project, ...others] = ours(await lizard.projects.list());
  if (project === undefined || others.length > 0)
    throw new Error(`a chave devia alcançar um projeto chamado ${projectName}, e só um`);
  const projectId = samples.protect(project.id, "[projectId]");
  for (const value of [project.name, project.slug]) samples.protect(value, "[project]");
  await http.recorded(
    "projects",
    () => lizard.projects.list(),
    undefined,
    // Only this one: a key that reaches the whole account also shows the others.
    (body) => ours(body as readonly Project[]),
  );

  const list = (): Promise<SandboxInfo[]> => Sandbox.list({ ...connection, projectId });
  const read = async (sandboxId: string): Promise<SandboxInfo | undefined> => {
    const info = await orAbsent(new Sandbox({ ...connection, sandboxId }).getInfo());
    return info?.status === "deleted" ? undefined : info;
  };
  const listSnapshots = async () =>
    (await Sandbox.snapshots(projectId, connection)).filter(({ name }) =>
      name.startsWith(snapshotPrefix),
    );

  const sandboxes: Kind = {
    name: "Sandbox",
    known: new Set(),
    absent: new Set(),
    unanswered: new Set(),
    find: async () => {
      for (const { sandboxId } of await list()) {
        if (sandboxes.known.has(sandboxId)) continue;
        // The listing does not show the labels.
        const labels = (await read(sandboxId))?.metadata;
        if (labels?.["factory"] !== mark) continue;
        sandboxes.known.add(sandboxId);
        sandboxes.unanswered.delete(labels["resource"] ?? "");
      }
    },
    statusOf: async (sandboxId) => {
      const info = await read(sandboxId);
      return info && (info.status ?? "unknown");
    },
    remove: (sandboxId) => new Sandbox({ ...connection, sandboxId }).kill(),
  };
  const snapshots: Kind = {
    name: "snapshot",
    known: new Set(),
    absent: new Set(),
    unanswered: new Set(),
    find: async () => {
      for (const { id, name } of await listSnapshots()) {
        snapshots.known.add(id);
        snapshots.unanswered.delete(name);
      }
    },
    statusOf: async (id) => (await orAbsent(Sandbox.getSnapshot(id, connection)))?.status,
    remove: (id) => orAbsent(Sandbox.deleteSnapshot(id, connection)),
  };

  const listed = async (name: string) =>
    (await listSnapshots()).find((snapshot) => snapshot.name === name);

  const create = async (snapshotId?: string): Promise<Created> => {
    const resource = randomUUID();
    const labels = { factory: mark, resource, owner: `work:${mark}`, auxiliary: "yes" };
    const options = {
      ...connection,
      ...lifetime,
      projectId,
      region: "us-east-1",
      size: "small",
      metadata: labels,
      ...(snapshotId === undefined ? {} : { snapshotId }),
    } as const;
    const name = snapshotId === undefined ? "create-from-base" : "create-from-snapshot";
    const sandbox = await answered(sandboxes, resource, signal, async () => {
      const created = await http.recorded(name, () =>
        // Nobody provokes the limit: it takes more than thirty Sandboxes at once.
        http.recorded("limit-refused", () => Sandbox.create("base", options), isOfLimit),
      );
      return [created.sandboxId, created];
    });
    return { sandbox, labels };
  };

  /** Returns the identity of the snapshot when it can be used. */
  const save = async ({ sandbox }: Created): Promise<string> => {
    const name = `${snapshotPrefix}${randomUUID()}`;
    const { id } = await answered(snapshots, name, signal, async () => {
      const created = await http.recorded("snapshot-created", () => sandbox.snapshot(name));
      return [created.id, created];
    });
    for (const limit = Date.now() + 15 * 60_000; ;) {
      const status = (await http.recorded("snapshots-listed", () => listed(name)))?.status;
      if (status === "ready") return id;
      if (status === "failed" || Date.now() > limit)
        throw new Error(`o snapshot não ficou pronto: ${status ?? "fora da listagem"}`);
      await sleep(2000, undefined, { signal });
    }
  };

  return {
    close: http.close,
    recorded: http.recorded,
    /** One that does not come out changes no result: the report says which ones are missing. */
    sample: async (...asked: Parameters<typeof http.recorded>): Promise<void> => {
      const [name] = asked;
      try {
        await http.recorded(...asked);
      } catch (error) {
        if (!samples.isKept(name))
          console.log(samples.clean(`  Sem a amostra ${name}: ${messageOf(error)}`));
      }
    },
    list,
    read,
    create: () => create(),

    /**
     * Another one with the files of this. The provider never deletes a snapshot by itself, so it exists for seconds:
     * the copy goes on without it.
     */
    copy: async (source: Created): Promise<Created> => {
      const snapshot = await save(source);
      try {
        const copy = await create(snapshot);
        await copy.sandbox.waitForStatus("running", { waitTimeoutMs: 120_000 });
        return copy;
      } finally {
        await askToDelete(snapshots, snapshot);
      }
    },

    /** From now on, it lives as long as a new one. */
    prolong: ({ sandbox }: Created): Promise<void> => sandbox.setTimeout(lifetime.timeoutMs),

    remove: ({ sandbox }: Created): Promise<boolean> => askToDelete(sandboxes, sandbox.sandboxId),

    /**
     * Deletes what this execution or another one left, and returns when nothing of it exists. Never throws: after
     * five minutes, says what may be left, and returns false.
     */
    cleanUp: (): Promise<boolean> =>
      http.uninterrupted(async () => {
        let isFirst = true;
        for (const limit = Date.now() + propagation; ; isFirst = false) {
          const left = [...(await sweep(sandboxes)), ...(await sweep(snapshots))];
          if (left.length === 0) return true;
          if (Date.now() > limit) {
            console.log([leftovers, ...left.map(samples.clean)].join("\n- "));
            return false;
          }
          if (isFirst) console.log("  Espero que tudo desapareça, por até 5 minutos.");
          await sleep(5000);
        }
      }),
  };
}

const codeOfPlan =
  /^(SANDBOX_(LIMIT_REACHED|RATE_LIMITED|SIZE_NOT_ALLOWED)|WORKSPACE_(SANDBOX|USAGE)_LIMIT|ACCOUNT_SNAPSHOTS_NOT_ALLOWED|TRIAL_.*)$/;

/** Any other 403 is a failure, and not a limit. */
function isOfLimit(status: number, body: unknown): boolean {
  // As the SDK reads it.
  const { code, error } = Object(body) as { code?: unknown; error?: unknown };
  return (
    status === 402 || status === 429 || (status === 403 && codeOfPlan.test(String(code ?? error)))
  );
}

/** Knows the creation from before it is asked until the end, whatever happens to the answer. */
async function answered<Thing>(
  { known, unanswered }: Kind,
  name: string,
  signal: AbortSignal,
  create: () => Promise<readonly [id: string, Thing]>,
): Promise<Thing> {
  signal.throwIfAborted();
  unanswered.add(name);
  try {
    const [id, thing] = await create();
    if (!id) throw new Error("a Lizard criou algo e não disse a identidade");
    known.add(id);
    unanswered.delete(name);
    return thing;
  } catch (error) {
    const status = error instanceof LizardError ? (error.status ?? 0) : 0;
    // Refused: nothing was created.
    if (status >= 400 && status < 500 && status !== 408) unanswered.delete(name);
    throw error;
  }
}

/** False if it failed. `cleanUp`, at the end, tries it again, and then a failure is told. */
const askToDelete = (kind: Kind, id: string): Promise<boolean> =>
  kind.remove(id).then(
    () => true,
    () => false,
  );

/** Asks to delete everything of that kind. Returns what still has to disappear, in words for the person. */
async function sweep(kind: Kind): Promise<readonly string[]> {
  const left: string[] = [];
  const attempt = async (what: string, work: () => Promise<unknown>): Promise<void> => {
    try {
      await work();
    } catch (error) {
      left.push(`${what}: ${messageOf(error)}`);
    }
  };
  await attempt(`a listagem de cada ${kind.name}`, kind.find);
  for (const id of kind.known)
    await attempt(`${kind.name} ${id}`, async () => {
      // Whatever a reading would say: the provider may take some time to show what it has just created.
      const isAsked = await askToDelete(kind, id);
      const status = await kind.statusOf(id);
      // Read as absent once, it may only not be visible yet.
      const isSure = status !== undefined || kind.absent.has(id);
      if (status === undefined) kind.absent.add(id);
      if (isAsked && isOver(status) && isSure) return kind.known.delete(id);
      return left.push(`${kind.name} ${id}, no estado ${status ?? "ausente"}`);
    });
  for (const name of kind.unanswered)
    left.push(`${kind.name} de uma criação sem resposta, que a listagem não mostra: ${name}`);
  return left;
}

async function orAbsent<Thing>(asked: Promise<Thing>): Promise<Thing | undefined> {
  try {
    return await asked;
  } catch (error) {
    if (error instanceof LizardError && error.status === 404) return undefined;
    throw error;
  }
}
