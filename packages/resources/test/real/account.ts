import { randomUUID } from "node:crypto";
import type { Clock } from "@factory/shared/clock";
import { type ConnectionOpts, Lizard, NotFoundError, Sandbox } from "@lizard-build/sdk";
import { createAsk } from "../../src/adapters/lizard/ask.ts";
import type { Access, SandboxProvider } from "../../src/application/sandbox-provider.ts";

/** By it the next run finds what a dead one left: a sandbox has it in a label, and a snapshot, in the name. */
const mark = "lizard-adapter";
const objectPrefix = `factory-${mark}-`;
const projectName = "shopfloor-acceptance";
const lifetimeMs = 60 * 60_000;

/** Something that costs while it exists. */
type Thing = {
  /** Null while nobody knows it: the creation may have no answer yet. */
  id: string | null;
  /** Lizard has already shown it. Before that, to be absent may only be not to appear yet. */
  isSeen: boolean;
  /** When it was asked for, in the time of the clock. */
  readonly since: number;
};

export type Machine = {
  readonly resource: string;
  readonly instance: string;
  readonly since: number;
};

export type Account = Awaited<ReturnType<typeof openAccount>>;

/**
 * Creates, reads and saves by the adapter, and knows all that has to disappear at the end. What the adapter has no
 * function for goes by the SDK: to find the project, to erase what has the mark, and to give a sandbox an end.
 */
export async function openAccount(deps: {
  readonly key: string;
  readonly provider: SandboxProvider;
  readonly clock: Clock;
  /** After it nothing else is created. */
  readonly signal: AbortSignal;
  readonly say: (line: string) => void;
  /** From now on, this value does not appear in what the run says. */
  readonly protect: (value: string, replacement: string) => void;
}) {
  const { key, provider, clock, signal, say, protect } = deps;
  const windowMs = provider.propagationMinutes * 60_000;
  const ask = createAsk(clock, "https://lizard.build");
  const inLizard = <Answer>(work: (connection: ConnectionOpts) => Promise<Answer>) =>
    ask(key, 30, work);

  const projects = await inLizard((connection) => new Lizard(connection).projects.list());
  const [project, ...others] = projects.filter(({ name }) => name === projectName);
  if (project === undefined || others.length > 0)
    throw new Error(`a chave devia alcançar um projeto chamado ${projectName}, e só um`);
  protect(project.id, "[projectId]");
  for (const [name, value] of Object.entries(project))
    if (name.startsWith("workspace") && typeof value === "string") protect(value, `[${name}]`);
  const access: Access = { key, project: project.id, region: "us-east-1", size: "small" };

  /** By the resource in the label. */
  const sandboxes = new Map<string, Thing>();
  /** By the name. */
  const snapshots = new Map<string, Thing>();
  /** Without the mark: they are never asked again, nor touched. */
  const foreign = new Set<string>();
  /** A creation was sent, and nothing came yet. */
  let isCreating = false;

  /** Known from before it is asked until it disappears, whatever happens to the answer. */
  function expect(things: Map<string, Thing>, name: string): Thing {
    signal.throwIfAborted();
    const thing: Thing = { id: null, isSeen: false, since: clock.elapsed() };
    things.set(name, thing);
    return thing;
  }

  function found(things: Map<string, Thing>, name: string, id: string): void {
    const thing = things.get(name) ?? { id, isSeen: true, since: clock.elapsed() };
    thing.id = id;
    thing.isSeen = true;
    things.set(name, thing);
  }

  /** Null: there is none. */
  const infoOf = (sandboxId: string) =>
    inLizard(async (connection) => {
      try {
        const info = await new Sandbox({ ...connection, sandboxId }).getInfo();
        return info.status === "deleted" ? null : info;
      } catch (error) {
        if (error instanceof NotFoundError && error.message === "Sandbox not found") return null;
        throw error;
      }
    });

  async function eraseSandbox(resource: string, thing: Thing, sandboxId: string): Promise<void> {
    const isErased = await inLizard((connection) =>
      new Sandbox({ ...connection, sandboxId }).kill(),
    );
    const info = await infoOf(sandboxId);
    thing.isSeen ||= isErased || info !== null;
    const isLate = clock.elapsed() - thing.since > windowMs;
    if (info === null && (thing.isSeen || isLate)) sandboxes.delete(resource);
  }

  async function findSandboxes(attempt: Attempt): Promise<void> {
    const { project: projectId } = access;
    const listed = await inLizard((connection) => Sandbox.list({ ...connection, projectId }));
    const known = new Set([...sandboxes.values()].map(({ id }) => id));
    for (const { sandboxId } of listed) {
      if (foreign.has(sandboxId) || known.has(sandboxId)) continue;
      await attempt(`a leitura da Sandbox ${sandboxId}, que pode não ser do roteiro`, async () => {
        // The listing does not show the labels.
        const info = await infoOf(sandboxId);
        // Listed, and not read yet: the next pass asks again.
        if (info === null) return;
        const labels = info.metadata;
        if (labels?.["factory"] === mark)
          found(sandboxes, labels["resource"] ?? sandboxId, sandboxId);
        else foreign.add(sandboxId);
      });
    }
  }

  async function eraseSnapshots(attempt: Attempt): Promise<void> {
    const listed = await inLizard((connection) => Sandbox.snapshots(access.project, connection));
    const ours = new Map(
      listed.filter(({ name }) => name.startsWith(objectPrefix)).map(({ name, id }) => [name, id]),
    );
    for (const [name, id] of ours) {
      found(snapshots, name, id);
      await attempt(`apagar o snapshot ${name}`, () =>
        inLizard((connection) =>
          Sandbox.deleteSnapshot(id, connection).catch((error: unknown) => {
            // The listing may still show one that is gone.
            if (!(error instanceof NotFoundError)) throw error;
          }),
        ),
      );
    }
    for (const [name, { isSeen }] of snapshots)
      if (isSeen && !ours.has(name)) snapshots.delete(name);
  }

  /** One pass over everything. Says what is still there, and what failed. */
  async function sweep(): Promise<readonly string[]> {
    const failures: string[] = [];
    const attempt: Attempt = async (what, work) => {
      try {
        await work();
      } catch (error) {
        failures.push(`${what}: ${(error as Error).message}`);
      }
    };
    // The ones that it already knows come first: one of them may have no end.
    for (const [resource, thing] of sandboxes) {
      const { id } = thing;
      if (id !== null)
        await attempt(`apagar a Sandbox ${id}`, () => eraseSandbox(resource, thing, id));
    }
    await attempt("a lista das Sandboxes", () => findSandboxes(attempt));
    // One that starts from a snapshot would lose it on the way, and its answer would prove nothing.
    if (isCreating) failures.push("uma criação ainda sem resposta");
    else await attempt("a lista dos snapshots", () => eraseSnapshots(attempt));
    return [
      ...[...sandboxes].map(([resource, { id }]) =>
        id === null
          ? `uma Sandbox do roteiro, de uma criação sem resposta, que ainda não achei: ${resource}`
          : `Sandbox ${id}, do roteiro`,
      ),
      ...[...snapshots.keys()].map((name) => `snapshot ${name}, do roteiro`),
      ...failures,
    ];
  }

  return {
    access,

    async create(from: { readonly snapshot: string } | "construction"): Promise<Machine | null> {
      const resource = randomUUID();
      const thing = expect(sandboxes, resource);
      isCreating = true;
      // From here until the request leaves nothing waits.
      const answer = await provider.create(access, {
        resource,
        mark,
        owner: { type: "work", unit: mark },
        auxiliary: from === "construction",
        from,
      });
      isCreating = false;
      if (answer.kind === "refused") sandboxes.delete(resource);
      if (answer.kind !== "created") return null;
      thing.id = answer.instance;
      return { resource, instance: answer.instance, since: thing.since };
    },

    /** Null: it was not accepted. */
    async save({ instance }: Machine): Promise<string | null> {
      const object = `${objectPrefix}${randomUUID()}`;
      expect(snapshots, object);
      const { kind } = await provider.save(access, instance, object);
      if (kind === "refused") snapshots.delete(object);
      return kind === "accepted" ? object : null;
    },

    async read({ resource, instance }: Machine) {
      const answer = await provider.read(access, instance);
      const thing = sandboxes.get(resource);
      if (thing === undefined) return answer;
      if (answer === "absent" && thing.isSeen) sandboxes.delete(resource);
      thing.isSeen ||= answer === "alive" || answer === "terminal";
      return answer;
    },

    /** From now on Lizard erases it by itself. */
    giveEnd: ({ instance }: Machine) =>
      inLizard((connection) =>
        new Sandbox({ ...connection, sandboxId: instance }).setTimeout(lifetimeMs, {
          onTimeout: "delete",
        }),
      ),

    eraseSnapshots: () => eraseSnapshots((_what, work) => work().then(() => undefined)),

    /**
     * Erases what this run or another one left, and returns when nothing of it exists. Never throws: after the time
     * that something may take to appear, says what may be left, and returns false.
     */
    async cleanUp(): Promise<boolean> {
      const end = clock.elapsed() + windowMs;
      for (let isFirst = true; ; isFirst = false) {
        const left = await sweep();
        if (left.length === 0) return true;
        if (clock.elapsed() > end) {
          say(
            `Pode ter sobrado algo na Lizard, no projeto ${projectName}. O que é do roteiro custa enquanto existir:`,
          );
          for (const line of left) say(`- ${line}`);
          say(
            "Rode de novo, que o roteiro começa por apagar o que sobrou. No painel, só apague o que a lista acima diz ser do roteiro.",
          );
          return false;
        }
        if (isFirst) say("  Espero que tudo desapareça, por até 5 minutos.");
        await clock.sleep(5000);
      }
    },
  };
}

type Attempt = (what: string, work: () => Promise<unknown>) => Promise<void>;
