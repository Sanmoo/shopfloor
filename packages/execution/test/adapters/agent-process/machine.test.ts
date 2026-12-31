import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, onTestFinished, test } from "vitest";
import { machineProcesses } from "../../../src/adapters/agent-process/machine.ts";

let proc: string;
beforeEach(async () => {
  proc = await mkdtemp(join(tmpdir(), "proc-"));
  await put("sys/kernel/random/boot_id", "b1\n");
});
afterEach(() => rm(proc, { recursive: true }));

async function put(path: string, content: string): Promise<void> {
  await mkdir(join(proc, path, ".."), { recursive: true });
  await writeFile(join(proc, path), content);
}
/** A process with that instant of start. The name tries to look like the end of the name. */
async function putProcess(
  pid: number,
  environment: string,
  { state = "S", command = "" } = {},
): Promise<void> {
  const fields = [state, ...Array.from({ length: 18 }, () => "0"), "777", "0"];
  await put(`${pid}/stat`, `${pid} (a) Z 1 (b) ${fields.join(" ")}\n`);
  await put(`${pid}/environ`, environment);
  await put(`${pid}/cmdline`, command);
}

const mark = "0123456789abcdef/i1";
const environment = `PATH=/usr/bin\0FACTORY_AGENT=${mark}\0`;
const identity = { boot: "b1", processes: [{ pid: 10, startedAt: "777" }] };
const read = (known: typeof identity | null) => machineProcesses(proc).read(mark, known);

test("finds the processes of an invocation only by the variable", async () => {
  await putProcess(10, environment);
  await putProcess(11, `FACTORY_AGENT=${mark}2\0`);
  await putProcess(12, `OTHER=FACTORY_AGENT=${mark}\0`);
  expect(machineProcesses(proc).identify(mark)).toEqual(identity);
  expect(read(null)).toBe("alive");
});

test.each([
  { what: "the same number and start", known: identity, says: "alive" },
  {
    what: "the same number, with another start",
    known: { ...identity, processes: [{ pid: 10, startedAt: "776" }] },
    says: "gone",
  },
  {
    what: "a number that nobody has",
    known: { ...identity, processes: [{ pid: 11, startedAt: "777" }] },
    says: "gone",
  },
  { what: "another boot", known: { ...identity, boot: "b0" }, says: "gone" },
])("with $what: $says", async ({ known, says }) => {
  await putProcess(10, environment);
  expect(read(known)).toBe(says);
});

test.each([
  { what: "no process", found: undefined, says: "gone" },
  { what: "an empty `environ` and no command: it is ending", found: {}, says: "unknown" },
  { what: "the empty `environ` of a zombie", found: { state: "Z" }, says: "gone" },
  {
    what: "a program that somebody began without any variable",
    found: { command: "sleep\x0060\0" },
    says: "gone",
  },
])("without an identity, with $what: $says", async ({ found, says }) => {
  if (found) await putProcess(10, "", found);
  expect(read(null)).toBe(says);
});

test("ignores a process whose `environ` is denied", async () => {
  await putProcess(10, environment);
  await chmod(join(proc, "10/environ"), 0);
  expect(read(null)).toBe("gone");
});

test("a process that ended is gone, even if nobody collected it", async () => {
  await putProcess(10, "", { state: "Z" });
  expect(read(identity)).toBe("gone");
});

test("does not know when the machine does not answer", async () => {
  await putProcess(10, environment);
  await mkdir(join(proc, "11/environ"), { recursive: true });
  expect(read(null)).toBe("unknown");
  await rm(join(proc, "11"), { recursive: true });
  await chmod(proc, 0o300);
  expect(read(null)).toBe("unknown");
  await chmod(proc, 0o700);
  await rm(join(proc, "sys"), { recursive: true });
  expect(read(identity)).toBe("unknown");
});

test("kills only who has the same number and start", async () => {
  const sleeper = spawn("sleep", ["60"]);
  onTestFinished(() => void sleeper.kill("SIGKILL"));
  const { pid } = sleeper;
  if (pid === undefined) throw new Error("sleep did not start");
  const machine = machineProcesses("/proc");
  const boot = (await readFile("/proc/sys/kernel/random/boot_id", "utf8")).trim();
  const stat = await readFile(`/proc/${pid}/stat`, "utf8");
  const startedAt = stat.split(" ")[21] ?? "";

  machine.kill(mark, { boot, processes: [{ pid, startedAt: `${startedAt}0` }] });
  expect(machine.read(mark, { boot, processes: [{ pid, startedAt }] })).toBe("alive");
  expect(sleeper.killed || sleeper.signalCode).toBeFalsy();

  machine.kill(mark, { boot, processes: [{ pid, startedAt }] });
  expect(await once(sleeper, "exit")).toEqual([null, "SIGKILL"]);
});
