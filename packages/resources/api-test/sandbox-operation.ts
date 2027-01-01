import { createHash, randomBytes } from "node:crypto";
import { constants, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import {
  chmod,
  copyFile,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { contractTests } from "@factory/shared/contract-tests";
import { assert, onTestFinished } from "vitest";
import type { Denied, NoFile, Output, SandboxOperation } from "../src/api/sandbox-operation.ts";
import type { Refused, Unreachable } from "../src/api/types.ts";

type Run = Parameters<SandboxOperation["run"]>[0];
type RunAnswer = Awaited<ReturnType<SandboxOperation["run"]>>;

/** The sandbox `resource` was offered, and nothing reached it yet. Its image has a variable `COLOR`, with `blue`. */
export type SandboxOperationSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<SandboxOperation>;
  resource: string;
  /** Another sandbox, which was not offered yet. */
  opening: string;
  /** The number of the user of the image. */
  user: number;
  /** An empty folder of this machine. */
  folder: string;
  /** Execution and Engineering let go of the sandbox. */
  release: () => Promise<void>;
  /** From now on nothing reaches the sandbox, and it goes on. */
  disconnect: () => void;
  /** The server inside falls, with everything that runs there, and another one begins. */
  fall: () => Promise<void>;
};

const KiB = 1024;
const MiB = 1024 * KiB;
const text = (content: string) => new TextEncoder().encode(content);
const textOf = (content: Uint8Array) => new TextDecoder().decode(content);
const digest = (content: Uint8Array) => createHash("sha256").update(content).digest("hex");

const commandOf = ({ resource }: SandboxOperationSetup, id: string, argv: readonly string[]) => ({
  resource,
  id,
  invocation: null,
  argv,
  cwd: "/workspace",
  seconds: 60,
  maxOutputBytes: 1000,
});
const shell = (setup: SandboxOperationSetup, id: string, script: string) =>
  commandOf(setup, id, ["sh", "-c", script]);

/** Of a command that ended by itself, with 0. */
async function outputOf(operation: SandboxOperation, command: Run): Promise<string> {
  const answer = await operation.run(command);
  assert(answer.kind === "finished", `${command.id} is ${answer.kind}`);
  assert.equal(answer.exitCode, 0, textOf(answer.stderr));
  return textOf(answer.stdout);
}

/** Waits for a command that writes `began`. */
async function begins(operation: SandboxOperation, resource: string): Promise<void> {
  const began = { resource, path: "/workspace/began", maxBytes: 100 };
  while ((await operation.readFile(began)).kind !== "read");
}

const calls = {
  run: (operation, setup) => operation.run(shell(setup, "c1", "true")),
  interrupt: (operation, { resource }) => operation.interrupt({ resource, id: "c1" }),
  readFile: (operation, { resource }) =>
    operation.readFile({ resource, path: "/workspace/file", maxBytes: 100 }),
  writeFile: (operation, { resource }) =>
    operation.writeFile({ resource, path: "/workspace/file", content: text("new") }),
  putFile: async (operation, { resource, folder }) => {
    const from = join(folder, "from");
    await writeFile(from, "content");
    return await operation.putFile({ resource, from, to: "/workspace/file", seconds: 60 });
  },
  takeFile: async (operation, { resource, folder }) => {
    const into = join(folder, "into");
    const file = { resource, path: "/workspace/file", into, maxBytes: 100, seconds: 60 };
    const answer = await operation.takeFile(file);
    assert.isFalse(existsSync(into));
    return answer;
  },
  putContent: async (operation, { resource, folder }) => {
    const from = join(folder, "content");
    await mkdir(from, { recursive: true });
    return await operation.putContent({ resource, name: "one", identity: "v1", from });
  },
} satisfies {
  [Name in keyof SandboxOperation]: (
    operation: SandboxOperation,
    setup: SandboxOperationSetup,
  ) => ReturnType<SandboxOperation[Name]>;
};

/** The two answers that every function has. */
const always = <Answer extends { readonly kind: string }>(
  call: (operation: SandboxOperation, setup: SandboxOperationSetup) => Promise<Answer>,
) => ({
  unreachable: {
    "nothing reaches the sandbox": async (setup: SandboxOperationSetup) => {
      const operation = await setup.open();
      setup.disconnect();
      return await call(operation, setup);
    },
  },
  refused: {
    "before it is offered, and after both protections are gone": async (
      setup: SandboxOperationSetup,
    ) => {
      const operation = await setup.open();
      const reason = { code: "not-usable", text: "A Sandbox não aceita mais operações." };
      const early = await call(operation, { ...setup, resource: setup.opening });
      assert.deepEqual<unknown>(early, { kind: "refused", reason });
      let failure: unknown;
      await call(operation, { ...setup, resource: "S9" }).catch((error: unknown) => {
        failure = error;
      });
      assert.match(String(failure), /there was never a sandbox S9/);
      await setup.release();
      return await call(operation, setup);
    },
  },
});

/** What asks for a value out of its range is a defect of who asks. */
async function areOutOfRange(asked: readonly (() => Promise<unknown>)[]): Promise<void> {
  for (const [index, ask] of asked.entries()) {
    const failure = await ask().then(
      () => null,
      (error: unknown) => error,
    );
    assert.instanceOf(failure, RangeError, `the request ${index}`);
  }
}

/** One of 1 024 characters, in folders. */
const longPath = `${`${"d".repeat(200)}/`.repeat(5)}${"f".repeat(19)}`;

async function folderToPut({ folder }: SandboxOperationSetup): Promise<string> {
  const from = join(folder, "content");
  await mkdir(dirname(join(from, longPath)), { recursive: true });
  await writeFile(join(from, longPath), "far");
  await writeFile(join(from, "run"), "#!/bin/sh\necho ran\n", { mode: 0o700 });
  await mkdir(join(from, "ação"), { mode: 0o700 });
  await writeFile(join(from, "ação/empty"), "", { mode: 0o600 });
  return from;
}

export const sandboxOperationContractTests = contractTests<SandboxOperation, SandboxOperationSetup>(
  "sandbox-operation",
  "provided",
  {
    run: {
      finished: {
        "with its code and its two outputs, also when it is not 0": async (setup) => {
          const operation = await setup.open();
          const first = await operation.run(shell(setup, "c1", "echo out; echo err >&2"));
          const outputs = { omittedStdout: 0, omittedStderr: 0 };
          assert.deepEqual(first, {
            kind: "finished",
            exitCode: 0,
            stdout: text("out\n"),
            stderr: text("err\n"),
            ...outputs,
          });
          const answer = await operation.run(shell(setup, "c2", "exit 3"));
          const nothing = { stdout: text(""), stderr: text("") };
          assert.deepEqual(answer, { kind: "finished", exitCode: 3, ...nothing, ...outputs });
          return answer;
        },
        "ended by a signal n: 128 + n": async (setup) => {
          const answer = await (await setup.open()).run(shell(setup, "c1", "kill -9 $$"));
          assert.include(answer, { exitCode: 137 });
          return answer;
        },
        "without a shell, in its folder, as the user and with the variables of the image": async (
          setup,
        ) => {
          const { resource, user } = setup;
          const operation = await setup.open();
          const path = "/workspace/sub/file";
          await operation.writeFile({ resource, path, content: text("here") });
          const command = { ...commandOf(setup, "c1", ["cat", "file"]), cwd: "/workspace/sub" };
          assert.equal(await outputOf(operation, command), "here");
          const look = shell(setup, "c2", "id -u; echo $COLOR");
          assert.equal(await outputOf(operation, look), `${user}\nblue\n`);
          const answer = await operation.run(commandOf(setup, "c3", ["printf", "%s", "$HOME"]));
          assert.deepInclude(answer, { stdout: text("$HOME") });
          return answer;
        },
        "an output at the limit, and one byte after it, which is not text": async (setup) => {
          const operation = await setup.open();
          const script = "printf 'ab\\377'; printf 'abc\\377' >&2";
          const command = { ...shell(setup, "c1", script), maxOutputBytes: 3 };
          const answer = await operation.run(command);
          assert.deepInclude(answer, {
            stdout: Uint8Array.of(0x61, 0x62, 0xff),
            omittedStdout: 0,
            stderr: Uint8Array.of(0x62, 0x63, 0xff),
            omittedStderr: 1,
          });
          return answer;
        },
        "the same `id` twice at the same time, and after a restart, runs once": async (setup) => {
          const operation = await setup.open();
          const command = shell(setup, "c1", "echo ran | tee -a times");
          const answers = await Promise.all([operation.run(command), operation.run(command)]);
          const reopened = await setup.open();
          const answer = await reopened.run(command);
          assert.deepEqual(answers, [answer, answer]);
          const times = await outputOf(reopened, shell(setup, "c2", "cat times"));
          assert.equal(times, "ran\n");
          return answer;
        },
        "what it leaves running ends with it, unless it is of an invocation": async (setup) => {
          const operation = await setup.open();
          // Who still runs holds the pipe open.
          const leave = "mkfifo pipe; exec 3<>pipe; sleep 60 > /dev/null 2>&1 &";
          const probe = "dd if=/dev/null of=pipe oflag=nonblock 2> /dev/null";
          await operation.run(shell(setup, "c1", leave));
          const alone = await operation.run(shell(setup, "c2", probe));
          assert.include(alone, { kind: "finished", exitCode: 1 });
          const kept = { ...shell(setup, "c3", `rm pipe; ${leave}`), invocation: "i1" };
          await operation.run(kept);
          const answer = await operation.run(shell(setup, "c4", probe));
          assert.include(answer, { exitCode: 0 });
          return answer;
        },
        "a value out of its range throws, and nothing runs": async (setup) => {
          const operation = await setup.open();
          const command = shell(setup, "c1", "echo ran");
          const others = [
            { seconds: 0 },
            { seconds: 86_401 },
            { seconds: 1.5 },
            { maxOutputBytes: -1 },
            { maxOutputBytes: 131_073 },
          ];
          await areOutOfRange(
            others.map((other) => () => operation.run({ ...command, id: "c0", ...other })),
          );
          return await operation.run({ ...command, seconds: 86_400, maxOutputBytes: 131_072 });
        },
      },
      "timed-out": {
        "with what it wrote until then": async (setup) => {
          const command = { ...shell(setup, "c1", "echo one; sleep 60"), seconds: 1 };
          const answer = await (await setup.open()).run(command);
          assert.deepInclude(answer, { stdout: text("one\n"), omittedStdout: 0 });
          return answer;
        },
      },
      interrupted: {
        "while it runs, with what it wrote until then": async (setup) => {
          const { resource } = setup;
          const operation = await setup.open();
          const ran = operation.run(shell(setup, "c1", "echo one; echo > began; sleep 60"));
          await begins(operation, resource);
          assert.equal((await operation.interrupt({ resource, id: "c1" })).kind, "stopped");
          const answer = await ran;
          assert.deepInclude(answer, { stdout: text("one\n") });
          return answer;
        },
        "before it arrives, and it does not run, also after a restart": async (setup) => {
          const { resource } = setup;
          await (await setup.open()).interrupt({ resource, id: "c1" });
          const operation = await setup.open();
          const answer = await operation.run(shell(setup, "c1", "echo ran > ran"));
          const ran = { resource, path: "/workspace/ran", maxBytes: 100 };
          assert.equal((await operation.readFile(ran)).kind, "missing");
          return answer;
        },
      },
      "not-started": {
        "the program does not exist": async (setup) => {
          const answer = await (await setup.open()).run(commandOf(setup, "c1", ["no-such-one"]));
          assert(answer.kind === "not-started");
          assert.match(answer.detail, /^.*no-such-one.*$/);
          return answer;
        },
      },
      lost: {
        "it had ended, and the server fell: it does not run again": async (setup) => {
          const command = shell(setup, "c1", "echo ran >> times");
          assert.equal((await (await setup.open()).run(command)).kind, "finished");
          await setup.fall();
          const operation = await setup.open();
          const answer = await operation.run(command);
          const times = await outputOf(operation, shell(setup, "c2", "cat times"));
          assert.equal(times, "ran\n");
          return answer;
        },
      },
      ...always(calls.run),
    },
    interrupt: {
      stopped: {
        "it runs": async (setup) => {
          const { resource } = setup;
          const operation = await setup.open();
          const ran = operation.run(shell(setup, "c1", "echo > began; sleep 60"));
          await begins(operation, resource);
          const answer = await operation.interrupt({ resource, id: "c1" });
          assert.equal((await ran).kind, "interrupted");
          return answer;
        },
        "it had ended, and its answer is the same": async (setup) => {
          const { resource } = setup;
          const operation = await setup.open();
          const command = shell(setup, "c1", "echo one");
          const before = await operation.run(command);
          const answer = await operation.interrupt({ resource, id: "c1" });
          assert.deepEqual(await operation.run(command), before);
          return answer;
        },
        "it never arrived, also when it is asked again": async ({ open, resource }) => {
          const operation = await open();
          await operation.interrupt({ resource, id: "c1" });
          return await operation.interrupt({ resource, id: "c1" });
        },
      },
      ...always(calls.interrupt),
    },
    readFile: {
      read: {
        "whole: empty, of 256 KiB and one byte more, and of 8 MiB": async (setup) => {
          const { resource, folder } = setup;
          const operation = await setup.open();
          const path = "/workspace/file";
          const from = join(folder, "from");
          const maxBytes = 8 * MiB;
          const readWith = async (bytes: number) => {
            const content = randomBytes(bytes);
            await writeFile(from, content);
            await operation.putFile({ resource, from, to: path, seconds: 60 });
            const answer = await operation.readFile({ resource, path, maxBytes });
            assert(answer.kind === "read");
            assert.equal(digest(answer.content), digest(content));
            return answer;
          };
          await readWith(0);
          await readWith(256 * KiB);
          await readWith(256 * KiB + 1);
          await areOutOfRange([
            () => operation.readFile({ resource, path, maxBytes: maxBytes + 1 }),
            () => operation.readFile({ resource, path, maxBytes: -1 }),
          ]);
          return await readWith(maxBytes);
        },
      },
      missing: {
        "nothing is there": async (setup) => await calls.readFile(await setup.open(), setup),
      },
      "not-a-file": {
        "it is a folder": async ({ open, resource }) =>
          await (await open()).readFile({ resource, path: "/workspace", maxBytes: 100 }),
      },
      "too-large": {
        "one byte more than was asked, in a small file and in a large one": async (setup) => {
          const { resource, folder } = setup;
          const operation = await setup.open();
          const path = "/workspace/file";
          await operation.writeFile({ resource, path, content: text("12345") });
          const small = await operation.readFile({ resource, path, maxBytes: 4 });
          assert.deepEqual(small, { kind: "too-large", bytes: 5 });
          const from = join(folder, "from");
          const bytes = 300 * KiB;
          await writeFile(from, new Uint8Array(bytes));
          await operation.putFile({ resource, from, to: path, seconds: 60 });
          const answer = await operation.readFile({ resource, path, maxBytes: bytes - 1 });
          assert.deepEqual(answer, { kind: "too-large", bytes });
          return answer;
        },
      },
      denied: {
        "a folder of the path is a file": async (setup) => {
          const { resource } = setup;
          const operation = await setup.open();
          await calls.writeFile(operation, setup);
          const path = "/workspace/file/inside";
          const answer = await operation.readFile({ resource, path, maxBytes: 100 });
          assert(answer.kind === "denied");
          assert.match(answer.detail, /^.+$/);
          return answer;
        },
      },
      ...always(calls.readFile),
    },
    writeFile: {
      written: {
        "the folders are made, the whole file changes, and it can still be run": async (setup) => {
          const { resource } = setup;
          const operation = await setup.open();
          const file = { resource, path: "/workspace/new/deep/file" };
          await operation.writeFile({ ...file, content: text("echo a longer one") });
          const prepare = "chmod 750 new/deep/file; ln -s new/deep/file link";
          await outputOf(operation, shell(setup, "c1", prepare));
          const content = text("echo two");
          const again = { resource, path: "/workspace/link", content };
          await operation.writeFile(again);
          const answer = await operation.writeFile(again);
          const now = await operation.readFile({ ...file, maxBytes: 100 });
          assert.deepEqual(now, { kind: "read", content: new Uint8Array(content) });
          const look = shell(setup, "c2", "stat -c %a new/deep/file; test -L link && ./link");
          assert.equal(await outputOf(operation, look), "750\ntwo\n");
          return answer;
        },
        "up to 1 MiB": async ({ open, resource }) => {
          const operation = await open();
          const file = { resource, path: "/workspace/file" };
          const large = new Uint8Array(MiB + 1);
          await areOutOfRange([() => operation.writeFile({ ...file, content: large })]);
          return await operation.writeFile({ ...file, content: large.subarray(1) });
        },
      },
      denied: {
        "a folder is there": async ({ open, resource }) => {
          const content = text("new");
          return await (await open()).writeFile({ resource, path: "/workspace", content });
        },
      },
      ...always(calls.writeFile),
    },
    putFile: {
      put: {
        "40 MiB, and an empty one, go and come back the same": async (setup) => {
          const { resource, folder } = setup;
          const operation = await setup.open();
          const path = "/workspace/new/file";
          const from = join(folder, "from");
          const carry = async (content: Uint8Array) => {
            await writeFile(from, content);
            const answer = await operation.putFile({ resource, from, to: path, seconds: 1800 });
            const into = join(folder, `into-${content.length}`);
            const file = { resource, path, into, maxBytes: content.length, seconds: 1800 };
            const taken = await operation.takeFile(file);
            assert.deepEqual(taken, { kind: "taken", bytes: content.length });
            assert.equal(digest(await readFile(into)), digest(content));
            return answer;
          };
          await carry(randomBytes(40 * MiB));
          await areOutOfRange(
            [0, 1801].map(
              (seconds) => () => operation.putFile({ resource, from, to: path, seconds }),
            ),
          );
          return await carry(new Uint8Array());
        },
      },
      denied: {
        "a folder of the path is a file": async (setup) => {
          const { resource, folder } = setup;
          const operation = await setup.open();
          await calls.putFile(operation, setup);
          const file = { resource, from: join(folder, "from"), seconds: 60 };
          return await operation.putFile({ ...file, to: "/workspace/file/inside" });
        },
      },
      ...always(calls.putFile),
    },
    takeFile: {
      taken: {
        "what is there now, without taking the place of a file of this machine": async (setup) => {
          const { resource, folder } = setup;
          const operation = await setup.open();
          await calls.writeFile(operation, setup);
          const into = join(folder, "into");
          const file = { resource, path: "/workspace/file", into, maxBytes: 3, seconds: 60 };
          await areOutOfRange([
            () => operation.takeFile({ ...file, seconds: 0 }),
            () => operation.takeFile({ ...file, seconds: 1801 }),
            () => operation.takeFile({ ...file, maxBytes: -1 }),
          ]);
          const answer = await operation.takeFile(file);
          assert.equal(await readFile(into, "utf8"), "new");
          await operation.writeFile({ ...file, content: text("two") });
          const failure = await operation.takeFile(file).catch((error: unknown) => error);
          assert.instanceOf(failure, Error);
          assert.equal(await readFile(into, "utf8"), "new");
          assert.sameMembers(await readdir(folder), ["into"]);
          return answer;
        },
      },
      missing: {
        "nothing is there": async (setup) => await calls.takeFile(await setup.open(), setup),
      },
      "not-a-file": {
        "it is a folder": async (setup) => {
          const operation = await setup.open();
          await outputOf(operation, shell(setup, "c1", "mkdir file"));
          return await calls.takeFile(operation, setup);
        },
      },
      "too-large": {
        "one byte more than was asked": async (setup) => {
          const operation = await setup.open();
          await outputOf(operation, shell(setup, "c1", "printf %101s > file"));
          const answer = await calls.takeFile(operation, setup);
          assert.deepEqual(answer, { kind: "too-large", bytes: 101 });
          return answer;
        },
      },
      denied: {
        "a folder of the path is a file": async (setup) => {
          const { resource, folder } = setup;
          const operation = await setup.open();
          await calls.writeFile(operation, setup);
          const into = join(folder, "into");
          const file = { resource, into, maxBytes: 100, seconds: 60 };
          const answer = await operation.takeFile({ ...file, path: "/workspace/file/inside" });
          assert.isFalse(existsSync(into));
          return answer;
        },
      },
      ...always(calls.takeFile),
    },
    putContent: {
      put: {
        "whole, with 0755 in what is a folder or runs, and 0644 in the rest": async (setup) => {
          const { resource, user } = setup;
          const operation = await setup.open();
          const from = await folderToPut(setup);
          const answer = await operation.putContent({
            resource,
            name: "one",
            identity: "v1",
            from,
          });
          assert.deepEqual(answer, { kind: "put", path: "/workspace/inputs/one" });
          const look = { ...shell(setup, "c1", ""), cwd: "/workspace/inputs/one" };
          const script = "stat -c '%a %u' . ação run ação/empty; ./run";
          const modes = await outputOf(operation, { ...look, argv: ["sh", "-c", script] });
          const [runs, rest] = [`755 ${user}\n`, `644 ${user}\n`];
          assert.equal(modes, `${runs}${runs}${runs}${rest}ran\n`);
          const odd = "find . -type d ! -perm 755; find . -type f ! -name run ! -perm 644";
          const argv = ["sh", "-c", `${odd}; cat "$1"; wc -c < ação/empty`, "sh", longPath];
          assert.equal(await outputOf(operation, { ...look, id: "c2", argv }), "far0\n");
          return answer;
        },
        "the same name and identity again, after a restart: what is there stays": async (setup) => {
          const { resource } = setup;
          const from = await folderToPut(setup);
          const content = { resource, name: "one", identity: "v1", from };
          const answer = await (await setup.open()).putContent(content);
          await writeFile(join(from, "run"), "of another version");
          const operation = await setup.open();
          assert.deepEqual(await operation.putContent(content), answer);
          const command = { ...commandOf(setup, "c1", ["./run"]), cwd: "/workspace/inputs/one" };
          assert.equal(await outputOf(operation, command), "ran\n");
          const other = await operation.putContent({ ...content, name: "two", identity: "v2" });
          assert.deepEqual(other, { kind: "put", path: "/workspace/inputs/two" });
          const changed = await operation.putContent({ ...content, identity: "v2" });
          assert.equal(changed.kind, "conflict");
          return answer;
        },
        "a name that is not one segment throws": async (setup) => {
          const { resource, folder: from } = setup;
          const operation = await setup.open();
          const names = ["", ".", "..", "a/b", "/a", "a\0", "a".repeat(256)];
          await areOutOfRange(
            names.map(
              (name) => () => operation.putContent({ resource, name, identity: "v1", from }),
            ),
          );
          return await calls.putContent(operation, setup);
        },
      },
      conflict: {
        "the name has another identity, also after a restart": async (setup) => {
          const { resource, folder: from } = setup;
          const content = { resource, name: "one", identity: "v1", from };
          await (await setup.open()).putContent(content);
          const operation = await setup.open();
          return await operation.putContent({ ...content, identity: "v2" });
        },
      },
      denied: {
        "there is a link inside, and nothing arrives": async (setup) => {
          const { resource } = setup;
          const operation = await setup.open();
          const from = await folderToPut(setup);
          await symlink("run", join(from, "ação/link"));
          const content = { resource, name: "one", identity: "v1", from };
          const answer = await operation.putContent(content);
          assert.deepInclude(answer, { detail: "ação/link is not a folder nor a file" });
          assert.equal(await outputOf(operation, shell(setup, "c1", "ls")), "");
          return answer;
        },
      },
      ...always(calls.putContent),
    },
  },
);

export type TestCommand = {
  readonly resource: string;
  readonly invocation: string | null;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly seconds: number;
  /** Aborts when `interrupt` arrives, or when the test ends the sandbox or loses the answer. The function answers then, with what there was. */
  readonly signal: AbortSignal;
  /** The folder on this machine that plays that path of the sandbox: '/workspace/checkout' -> '/tmp/x/workspace/checkout'. */
  readonly local: (path: string) => string;
};
type TestOutput = {
  readonly stdout?: string | Uint8Array;
  readonly stderr?: string | Uint8Array;
};
export type TestResult =
  | (TestOutput & { readonly exitCode: number })
  | (TestOutput & { readonly timedOut: true })
  | { readonly notStarted: string };

/** To ask for a sandbox that was not opened throws. */
export type SandboxOperationControls = {
  /** It was offered, with an empty `/workspace`. */
  open(resource: string): void;
  /** From now on it refuses everything, and what ran there is unreachable. Without `open` before, it was never offered. */
  end(resource: string): void;
  /** Nothing reaches it, and what runs there goes on. */
  disconnect(resource: string): void;
  reconnect(resource: string): void;
  /** The command ends, if it still runs, and from now on it is `lost`. */
  loseAnswer(resource: string, id: string): void;
  /** The command, when it comes, does not begin before what this answers is called. */
  hold(resource: string, id: string): () => void;
};

const refused: Refused = {
  kind: "refused",
  reason: { code: "not-usable", text: "A Sandbox não aceita mais operações." },
};
const unreachable: Unreachable = { kind: "unreachable" };
const interrupted: RunAnswer = {
  kind: "interrupted",
  stdout: new Uint8Array(),
  stderr: new Uint8Array(),
  omittedStdout: 0,
  omittedStderr: 0,
};

function inRange(name: string, value: number, least: number, most: number): void {
  if (!Number.isSafeInteger(value) || value < least || value > most)
    throw new RangeError(`${name} is ${value}, and goes from ${least} to ${most}`);
}

function cut(content: string | Uint8Array = "", maxBytes: number) {
  const bytes = typeof content === "string" ? text(content) : new Uint8Array(content);
  const omitted = Math.max(0, bytes.length - maxBytes);
  return { kept: bytes.slice(omitted), omitted };
}

const denied = (error: unknown): Denied => ({
  kind: "denied",
  detail: (error as Error).message.replaceAll("\n", " "),
});

/** Where the file is, if it can be read whole. */
async function find(path: string, maxBytes: number): Promise<NoFile | { kind: "found" }> {
  try {
    const info = await stat(path);
    if (!info.isFile()) return { kind: "not-a-file" };
    return info.size > maxBytes ? { kind: "too-large", bytes: info.size } : { kind: "found" };
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? { kind: "missing" } : denied(error);
  }
}

/** At once: who reads sees the old one or the new one. A link stays, and the mode too. */
async function replace(path: string, content: Uint8Array): Promise<Denied | null> {
  try {
    const known = existsSync(path) ? await stat(path) : null;
    if (known && !known.isFile()) throw new Error(`${path} is not a regular file`);
    const target = known ? await realpath(path) : path;
    await mkdir(dirname(target), { recursive: true });
    const copy = `${target}.factory`;
    await writeFile(copy, content);
    await chmod(copy, known ? known.mode & 0o777 : 0o644);
    await rename(copy, target);
    return null;
  } catch (error) {
    return denied(error);
  }
}

async function copyFolder(from: string, to: string): Promise<Denied | null> {
  const entries = await readdir(from, { recursive: true, withFileTypes: true });
  const pathOf = (entry: (typeof entries)[number]) =>
    relative(from, join(entry.parentPath, entry.name));
  const odd = entries.find((entry) => !entry.isDirectory() && !entry.isFile());
  if (odd) return denied(new Error(`${pathOf(odd)} is not a folder nor a file`));
  if (existsSync(to)) return null;
  await mkdir(to, { recursive: true });
  for (const entry of entries) {
    const path = pathOf(entry);
    if (entry.isDirectory()) {
      await mkdir(join(to, path), { recursive: true });
      continue;
    }
    await mkdir(dirname(join(to, path)), { recursive: true });
    await copyFile(join(from, path), join(to, path));
    const { mode } = await stat(join(from, path));
    await chmod(join(to, path), (mode & 0o111) === 0 ? 0o644 : 0o755);
  }
  return null;
}

type Command = {
  readonly controller: AbortController;
  readonly answer: Promise<RunAnswer>;
  /** Answers `lost` to who waits for it. */
  readonly lose: () => void;
};
const settled = (answer: RunAnswer): Command => ({
  controller: new AbortController(),
  answer: Promise.resolve(answer),
  lose: () => {},
});

/**
 * The files are real, in a folder that ends with the test: `run` finds there what `putFile` puts, and `takeFile` brings
 * what it writes. There is no clock: `run` says when the time of a command ended, and that a program does not exist.
 * `whenOver`: for a folder that more than one test shares.
 */
export function sandboxOperationStandIn(
  run: (command: TestCommand) => Promise<TestResult>,
  whenOver: (clean: () => void) => void = onTestFinished,
): SandboxOperation & SandboxOperationControls {
  const folder = mkdtempSync(join(tmpdir(), "sandbox-operation-"));
  whenOver(() => rmSync(folder, { recursive: true, force: true }));
  type Sandbox = {
    readonly local: (path: string) => string;
    isUsable: boolean;
    /** Resolves when the contact is lost. */
    contact: PromiseWithResolvers<Unreachable> & { isLost?: true };
    readonly commands: Map<string, Command>;
    readonly holds: Map<string, Promise<void>>;
    readonly contents: Map<string, string>;
  };
  const sandboxes = new Map<string, Sandbox>();

  function make(resource: string, isUsable: boolean): Sandbox {
    const root = join(folder, String(sandboxes.size));
    mkdirSync(join(root, "workspace"), { recursive: true });
    const sandbox: Sandbox = {
      local: (path) => join(root, resolve("/", path)),
      isUsable,
      contact: Promise.withResolvers(),
      commands: new Map(),
      holds: new Map(),
      contents: new Map(),
    };
    sandboxes.set(resource, sandbox);
    return sandbox;
  }
  function known(resource: string): Sandbox {
    const sandbox = sandboxes.get(resource);
    if (sandbox === undefined) throw new Error(`there was never a sandbox ${resource}`);
    return sandbox;
  }

  async function operate<Answer>(
    resource: string,
    work: (sandbox: Sandbox) => Promise<Answer>,
  ): Promise<Answer | Unreachable | Refused> {
    const sandbox = known(resource);
    if (!sandbox.isUsable) return refused;
    return sandbox.contact.isLost ? unreachable : await work(sandbox);
  }

  function begin(sandbox: Sandbox, request: Run): Command {
    const { resource, id, invocation, argv, cwd, seconds, maxOutputBytes } = request;
    const controller = new AbortController();
    const { signal } = controller;
    const { promise: answer, resolve: settle, reject } = Promise.withResolvers<RunAnswer>();
    async function live(): Promise<RunAnswer> {
      const aborted = new Promise((end) => signal.addEventListener("abort", end));
      await Promise.race([sandbox.holds.get(id), aborted]);
      if (signal.aborted) return interrupted;
      const { local } = sandbox;
      const command = { resource, invocation, argv, cwd, seconds, signal, local };
      const result = await run(command).catch((error: unknown): TestResult => {
        // A process that was aborted usually says so by failing.
        if (signal.aborted) return { exitCode: 0 };
        throw error;
      });
      if ("notStarted" in result) return { kind: "not-started", detail: result.notStarted };
      const stdout = cut(result.stdout, maxOutputBytes);
      const stderr = cut(result.stderr, maxOutputBytes);
      const output: Output = {
        stdout: stdout.kept,
        stderr: stderr.kept,
        omittedStdout: stdout.omitted,
        omittedStderr: stderr.omitted,
      };
      if (signal.aborted) return { ...output, kind: "interrupted" };
      if ("timedOut" in result) return { ...output, kind: "timed-out" };
      return { ...output, kind: "finished", exitCode: result.exitCode };
    }
    live().then(settle, reject);
    return { controller, answer, lose: () => settle({ kind: "lost" }) };
  }

  return {
    run: async (request) => {
      inRange("seconds", request.seconds, 1, 86_400);
      inRange("maxOutputBytes", request.maxOutputBytes, 0, 128 * KiB);
      return await operate(request.resource, async (sandbox) => {
        const { commands, contact } = sandbox;
        const command = commands.get(request.id) ?? begin(sandbox, request);
        commands.set(request.id, command);
        // It goes on without the contact, and only its answer does not come.
        return await Promise.race([command.answer, contact.promise]);
      });
    },
    interrupt: async ({ resource, id }) =>
      await operate(resource, async ({ commands }) => {
        const command = commands.get(id) ?? settled(interrupted);
        commands.set(id, command);
        command.controller.abort();
        await command.answer;
        return { kind: "stopped" };
      }),
    async readFile({ resource, path, maxBytes }) {
      inRange("maxBytes", maxBytes, 0, 8 * MiB);
      return await operate(resource, async ({ local }) => {
        const found = await find(local(path), maxBytes);
        if (found.kind !== "found") return found;
        return { kind: "read", content: new Uint8Array(await readFile(local(path))) };
      });
    },
    async writeFile({ resource, path, content }) {
      inRange("the length of content", content.length, 0, MiB);
      return await operate(
        resource,
        async ({ local }) => (await replace(local(path), content)) ?? { kind: "written" },
      );
    },
    async putFile({ resource, from, to, seconds }) {
      inRange("seconds", seconds, 1, 1800);
      return await operate(
        resource,
        async ({ local }) => (await replace(local(to), await readFile(from))) ?? { kind: "put" },
      );
    },
    async takeFile({ resource, path, into, maxBytes, seconds }) {
      inRange("maxBytes", maxBytes, 0, Number.MAX_SAFE_INTEGER);
      inRange("seconds", seconds, 1, 1800);
      return await operate(resource, async ({ local }) => {
        const found = await find(local(path), maxBytes);
        if (found.kind !== "found") return found;
        await copyFile(local(path), into, constants.COPYFILE_EXCL);
        return { kind: "taken", bytes: (await stat(into)).size };
      });
    },
    async putContent({ resource, name, identity, from }) {
      if (!/^[^/\0]{1,255}$/.test(name) || name === "." || name === "..")
        throw new RangeError(`${name} is not one segment of a path`);
      return await operate(resource, async ({ local, contents }) => {
        if ((contents.get(name) ?? identity) !== identity) return { kind: "conflict" };
        const path = `/workspace/inputs/${name}`;
        const failure = await copyFolder(from, local(path));
        if (failure) return failure;
        contents.set(name, identity);
        return { kind: "put", path };
      });
    },
    open: (resource) => void make(resource, true),
    end(resource) {
      const sandbox = sandboxes.get(resource) ?? make(resource, false);
      sandbox.isUsable = false;
      sandbox.contact.resolve(unreachable);
      for (const { controller } of sandbox.commands.values()) controller.abort();
    },
    disconnect(resource) {
      const { contact } = known(resource);
      contact.isLost = true;
      contact.resolve(unreachable);
    },
    reconnect: (resource) => void (known(resource).contact = Promise.withResolvers()),
    loseAnswer(resource, id) {
      const { commands } = known(resource);
      commands.get(id)?.lose();
      commands.get(id)?.controller.abort();
      commands.set(id, settled({ kind: "lost" }));
    },
    hold(resource, id) {
      const { promise, resolve: release } = Promise.withResolvers<void>();
      known(resource).holds.set(id, promise);
      return release;
    },
  };
}
