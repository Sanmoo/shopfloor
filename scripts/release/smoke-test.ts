import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { archive, dist, version } from "./release.ts";

const root = await mkdtemp(join(tmpdir(), "factory-smoke-test-"));
try {
  execFileSync("tar", ["-xzf", join(dist, archive), "-C", root]);
  // It would work only on this machine, where it leads to the repository.
  const absolute = execFileSync("find", [root, "-lname", "/*"], { encoding: "utf8" });
  if (absolute !== "") throw new Error(`há links absolutos na Release:\n${absolute}`);

  const release = join(root, "releases", version);
  await cp(join(import.meta.dirname, "config.yaml"), join(root, "config.yaml"));
  const factory = join(release, "factory.mjs");
  const run = (...args: string[]) => {
    console.log(`\n$ factory ${args.join(" ")}`);
    execFileSync(factory, args, { cwd: root, stdio: "inherit" });
  };
  run("config", "apply");
  await whileRunning(factory, () => {
    run("status");
    run("stop");
  });
  await checkProgram(join(release, "sandbox-program/linux-amd64/factory-sandbox"));
} finally {
  await rm(root, { recursive: true });
}
console.log(`\ndist/${archive} funciona.`);

/** Runs `work` with a Controller, which `work` stops. */
async function whileRunning(factory: string, work: () => void): Promise<void> {
  console.log("\n$ factory run");
  const controller = spawn(factory, ["run"], { cwd: root, stdio: ["ignore", "inherit", "pipe"] });
  try {
    const closed = once(controller, "close");
    const { promise: started, resolve } = Promise.withResolvers<void>();
    createInterface(controller.stderr).on("line", (line) => {
      console.error(line);
      if (line.includes("controller-started")) resolve();
    });
    await Promise.race([started, closed]);
    work();
    const [code] = (await closed) as [number | null];
    if (code !== 0) throw new Error(`factory run: ${code}`);
  } finally {
    // After the end, it does nothing.
    controller.kill("SIGKILL");
  }
}

/** The program of the sandbox answers with the version of the Release. */
async function checkProgram(program: string): Promise<void> {
  const sandbox = join(root, "sandbox");
  await mkdir(sandbox);
  // In namespaces of its own, as in a sandbox. What it starts ends with it.
  const isolated = "--user --map-root-user --mount --pid --fork --kill-child --mount-proc";
  const script = '"$1" serve --socket socket --root "$PWD" --detach && "$1" call --socket socket';
  const answer = execFileSync(
    "unshare",
    [...isolated.split(" "), "sh", "-c", script, "sh", program],
    { cwd: sandbox, env: { ...process.env, FACTORY_REQUEST: '{"op":"hello"}' }, encoding: "utf8" },
  );
  console.log(`\nfactory-sandbox: ${answer.trim()}`);
  if ((JSON.parse(answer) as { version?: string }).version !== version)
    throw new Error("o programa da Sandbox não responde a versão da Release");
}
