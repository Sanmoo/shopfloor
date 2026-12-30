import { readFile } from "node:fs/promises";
import type { Clock } from "@factory/shared/clock";
import type { Log } from "@factory/shared/log";
import {
  type ConnectionOpts,
  Lizard,
  NotFoundError,
  Sandbox,
  type SandboxOpts,
} from "@lizard-build/sdk";
import { z } from "zod";
import type { Access, SandboxProvider } from "../../application/sandbox-provider.ts";
import { createSandboxLink } from "../sandbox-link.ts";
import { createAsk, type LizardFailure, parsed } from "./ask.ts";
import { useHttp1 } from "./http1.ts";
import { script } from "./script.ts";
import { createTransport } from "./transport.ts";

const sandboxStates = new Map<string, "alive" | "terminal" | "absent">([
  ["creating", "alive"],
  ["starting", "alive"],
  ["running", "alive"],
  ["pausing", "alive"],
  ["paused", "alive"],
  ["resuming", "alive"],
  ["failed", "terminal"],
  ["stopped", "terminal"],
  ["error", "terminal"],
  ["crashed", "terminal"],
  ["deleted", "absent"],
]);
const snapshotStates = new Map<string, "usable" | "not-yet" | "absent">([
  ["ready", "usable"],
  ["building", "not-yet"],
  ["warming", "not-yet"],
  ["failed", "absent"],
]);
/** Only the state goes in the error, and from it to the log: the whole answer has a token. */
function meaningOf<Meaning>(states: ReadonlyMap<string, Meaning>, state: string): Meaning {
  const meaning = states.get(state);
  if (meaning === undefined) throw new Error(`an unknown state: ${state}`);
  return meaning;
}

const identity = z.string().min(1);
const projects = z.array(z.object({ id: z.string() }));
const listed = z.array(z.object({ sandboxId: identity }));
const snapshots = z.array(z.object({ id: identity, name: z.string(), status: z.string() }));

/** Null: there is none. Only the words of Lizard prove it: another 404 may come from something on the way. */
async function infoOf(connection: ConnectionOpts, sandboxId: string) {
  const info = z.object({
    sandboxId: z.literal(sandboxId),
    status: z.string(),
    metadata: z.object({ resource: z.string().optional() }).nullish(),
  });
  try {
    return parsed(info, await new Sandbox({ ...connection, sandboxId }).getInfo());
  } catch (error) {
    if (error instanceof NotFoundError && error.message === "Sandbox not found") return null;
    throw error;
  }
}

/** Once per process: until `close`, the requests to Lizard of the whole process go by HTTP/1.1. */
export function createLizard(deps: {
  readonly clock: Clock;
  readonly log: Log;
  /** The file with the program of the sandbox, for the instance that constructs an image. */
  readonly program: string;
  /** Only a test gives another. */
  readonly apiUrl?: string;
}): SandboxProvider {
  // Always given to the SDK: otherwise a variable of the environment could take the key to another address.
  const { clock, log, program, apiUrl = "https://lizard.build" } = deps;
  const ask = createAsk(clock, apiUrl);
  const close = useHttp1(new URL(apiUrl).origin);

  async function answered<Answer, Other>(
    call: string,
    { key }: Access,
    seconds: number,
    work: (connection: ConnectionOpts) => Promise<Answer>,
    otherwise: (kind: LizardFailure["kind"]) => Other,
  ): Promise<Answer | Other> {
    try {
      return await ask(key, seconds, work);
    } catch (error) {
      const { kind, message } = error as LizardFailure;
      log({ code: "lizard-failed", call, kind, reason: message });
      return otherwise(kind);
    }
  }

  return {
    // Twice the slowest that one took to appear, in the real test, is less than the minimum.
    propagationMinutes: 5,

    account: (access) =>
      answered(
        "account",
        access,
        30,
        async (connection) => {
          const seen = parsed(projects, await new Lizard(connection).projects.list());
          return seen.some(({ id }) => id === access.project) ? "reached" : "other";
        },
        (kind) => (kind === "key" ? "refused" : "failed"),
      ),

    create: (access, { resource, mark, owner, auxiliary, from }) =>
      answered(
        "create",
        access,
        120,
        async (connection) => {
          const options = {
            ...connection,
            ...(from === "construction" ? {} : { snapshotId: from.snapshot }),
            size: (from === "construction" ? "small" : access.size) as NonNullable<
              SandboxOpts["size"]
            >,
            // Without it, the SDK may repeat the creation by itself.
            region: access.region,
            // With `project`, the SDK would list the projects before.
            projectId: access.project,
            metadata: {
              factory: mark,
              resource,
              owner: `${owner.type}:${owner.unit}`,
              auxiliary: auxiliary ? "yes" : "no",
            },
            // Zero is without an end.
            ...(auxiliary
              ? { timeoutMs: 60 * 60_000, onTimeout: "delete" as const }
              : { timeoutMs: 0 }),
          };
          const { sandboxId } = await Sandbox.create("base", options);
          return { kind: "created", instance: parsed(identity, sandboxId) } as const;
        },
        (kind) => {
          if (kind === "unanswered") return { kind };
          return { kind: "refused", cause: kind === "key" ? "failure" : kind } as const;
        },
      ),

    read: (access, instance) =>
      answered(
        "read",
        access,
        30,
        async (connection) => {
          const info = await infoOf(connection, instance);
          return info === null ? "absent" : meaningOf(sandboxStates, info.status);
        },
        () => "failed",
      ),

    find(access, resource, known) {
      const end = clock.elapsed() + 30_000;
      return answered(
        "find",
        access,
        30,
        async (connection) => {
          const { project: projectId } = access;
          const all = parsed(listed, await Sandbox.list({ ...connection, projectId }));
          for (const { sandboxId } of all) {
            if (known.includes(sandboxId)) continue;
            // Nobody waits for the rest any more.
            if (clock.elapsed() >= end) throw new Error("the time ended");
            // The listing does not show the labels.
            const info = await infoOf(connection, sandboxId);
            if (info?.metadata?.resource === resource)
              return { kind: "found", instance: sandboxId } as const;
          }
          return { kind: "found", instance: null } as const;
        },
        () => ({ kind: "failed" }) as const,
      );
    },

    end: (access, instance) =>
      answered(
        "end",
        access,
        30,
        async (connection) => {
          await new Sandbox({ ...connection, sandboxId: instance }).kill();
          return "accepted" as const;
        },
        (kind) => (kind === "unanswered" ? kind : "refused"),
      ),

    link: ({ key }, instance, resource, from) => {
      const upload = from === "uploaded" ? () => readFile(program) : null;
      return createSandboxLink(createTransport(ask, { key, instance, resource, upload }), clock);
    },

    script,

    save: (access, instance, object) =>
      answered(
        "save",
        access,
        15 * 60,
        async (connection) => {
          const sandbox = new Sandbox({ ...connection, sandboxId: instance });
          parsed(z.object({ id: identity }), await sandbox.snapshot(object));
          return { kind: "accepted" } as const;
        },
        (kind) => {
          if (kind === "unanswered") return { kind };
          return { kind: "refused", cause: kind === "limit" ? kind : "failure" } as const;
        },
      ),

    readObject: (access, object) =>
      answered(
        "readObject",
        access,
        30,
        async (connection) => {
          const all = parsed(snapshots, await Sandbox.snapshots(access.project, connection));
          const found = all.find(({ name }) => name === object);
          if (found === undefined) return { kind: "absent" } as const;
          const kind = meaningOf(snapshotStates, found.status);
          return kind === "usable" ? { kind, snapshot: found.id } : { kind };
        },
        () => ({ kind: "failed" }) as const,
      ),

    close,
  };
}
