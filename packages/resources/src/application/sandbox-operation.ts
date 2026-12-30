import type { SandboxOperation } from "../api/sandbox-operation.ts";
import type { Refused, Unreachable } from "../api/types.ts";
import { reasonOf } from "../domain/reason.ts";
import { isUsable, nameContent, use } from "../domain/resource.ts";
import { change } from "./change.ts";
import type { ResourceRepository } from "./repositories.ts";
import type { SandboxLink, Unreachable as Silent } from "./sandbox-link.ts";
import type { Transfers } from "./transfers.ts";

const MiB = 1024 * 1024;
/** What one call to the program brings. Above it, the file comes in pieces. */
const maxBytesAtOnce = MiB / 4;
/** For what the contract gives no time. */
const readSeconds = 5 * 60;
const contentSeconds = 30 * 60;

function isInRange(name: string, value: number, least: number, most: number): void {
  if (Number.isSafeInteger(value) && value >= least && value <= most) return;
  throw new RangeError(`${name} is ${value}, and goes from ${least} to ${most}`);
}

function isSegment(name: string): void {
  if (/^[^/\0]{1,255}$/.test(name) && name !== "." && name !== "..") return;
  throw new RangeError(`${JSON.stringify(name)} is not one segment of a path`);
}

const refused: Refused = { kind: "refused", reason: reasonOf("not-usable") };
const isSilent = (answer: { readonly kind: string }): answer is Silent =>
  answer.kind === "unreachable";
const isTransferTime = (seconds: number) => isInRange("seconds", seconds, 1, 1800);

export function createSandboxOperation(deps: {
  readonly resources: ResourceRepository;
  /** Null: the file of the key is missing or not private. */
  readonly link: (id: string) => Promise<SandboxLink | null>;
  readonly transfers: Transfers;
  readonly reportSilence: (resource: string, detail: string) => void;
}): SandboxOperation {
  const { resources, transfers, reportSilence } = deps;

  function mayUse(id: string): boolean {
    const resource = resources.find(id);
    if (resource === undefined) throw new Error(`there was never a sandbox ${id}`);
    return isUsable(resource);
  }

  /** `work` begins with the sandbox already recorded as used: from there on, the end of its slot does not end it. */
  async function operate<Answer extends { readonly kind: string }>(
    id: string,
    work: (link: SandboxLink) => Promise<Answer | Silent>,
  ): Promise<Answer | Unreachable | Refused> {
    if (!mayUse(id)) return refused;
    const link = await deps.link(id);
    // Its slot may have ended meanwhile. From this look until the call leaves nothing waits.
    if (!mayUse(id)) return refused;
    if (link === null) {
      reportSilence(id, "the file of the key is missing or not private");
      return { kind: "unreachable" };
    }
    change(resources, id, use);
    const answer = await work(link);
    if (!isSilent(answer)) return answer;
    reportSilence(id, answer.detail);
    return { kind: "unreachable" };
  }

  return {
    async run({ resource, ...command }) {
      isInRange("seconds", command.seconds, 1, 86_400);
      isInRange("maxOutputBytes", command.maxOutputBytes, 0, MiB / 8);
      return await operate(resource, (link) => link.run(command));
    },
    interrupt: ({ resource, id }) => operate(resource, (link) => link.interrupt(id)),
    async readFile({ resource, path, maxBytes }) {
      isInRange("maxBytes", maxBytes, 0, 8 * MiB);
      return await operate(resource, async (link) => {
        const first = await link.read({ path, maxBytes: Math.min(maxBytes, maxBytesAtOnce) });
        if (first.kind !== "too-large" || maxBytes <= maxBytesAtOnce) return first;
        return await transfers.using(async (into) => {
          const file = await link.take({ path, into, maxBytes, seconds: readSeconds });
          if (file.kind !== "taken") return file;
          return { kind: "read", content: await transfers.read(into) } as const;
        });
      });
    },
    async writeFile({ resource, path, content }) {
      isInRange("the length of content", content.length, 0, MiB);
      return await operate(resource, (link) => link.write({ path, content }));
    },
    async putFile({ resource, from, to: path, seconds }) {
      isTransferTime(seconds);
      return await operate(resource, async (link) => {
        const answer = await link.place({ from, path, seconds });
        return answer.kind === "placed" ? { kind: "put" } : answer;
      });
    },
    async takeFile({ resource, path, into, maxBytes, seconds }) {
      isInRange("maxBytes", maxBytes, 0, Number.MAX_SAFE_INTEGER);
      isTransferTime(seconds);
      return await operate(resource, (link) =>
        transfers.using(async (arrived) => {
          const file = await link.take({ path, into: arrived, maxBytes, seconds });
          if (file.kind === "taken") await transfers.deliver(arrived, into);
          return file;
        }),
      );
    },
    async putContent({ resource, name, identity, from }) {
      isSegment(name);
      if (!mayUse(resource)) return refused;
      return await transfers.using(async (tar) => {
        const packed = await transfers.pack(from, tar);
        if (packed.kind === "denied") return packed;
        return await operate(resource, async (link) => {
          const named = resources.update(resource, (current) =>
            nameContent(current, name, identity),
          );
          if (named.kind === "conflict") return { kind: "conflict" };
          const path = `/workspace/inputs/${name}`;
          const answer = await link.unpack({ from: tar, path, seconds: contentSeconds });
          return answer.kind === "placed" ? { kind: "put", path } : answer;
        });
      });
    },
  };
}
