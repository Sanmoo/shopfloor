import { spawn } from "node:child_process";
import { once } from "node:events";
import { closeSync, openSync } from "node:fs";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fullNameOf } from "./github.ts";
import { projectOf } from "./lizard.ts";
import { controllerLog, environment, installation, repository } from "./machine.ts";
import { Failure } from "./report.ts";
import { mustRun, type Ran, run } from "./run.ts";
import { waitFor } from "./wait.ts";

export const release = process.env["VERSION"] ?? "";

const program = join(installation, "factory");

/** One line of the CLI, whatever the code it ends with. */
export const tryFactory = (...args: readonly string[]): Promise<Ran> =>
  run(program, args, installation);

/** One line of the CLI, which has to work. Returns what it printed. */
export const factory = (...args: readonly string[]): Promise<string> =>
  mustRun(`\`factory ${args.join(" ")}\``, program, args, installation);

const onlyMine = { mode: 0o600 };

/** Follows the installation guide, until the Configuration is applied. */
export async function install(credentials: {
  readonly ACCEPTANCE_APP_ID: string;
  readonly ACCEPTANCE_APP_PRIVATE_KEY: string;
  readonly LIZARD_API_KEY: string;
  readonly CLAUDE_CODE_OAUTH_TOKEN: string;
}): Promise<void> {
  const dist = join(repository, "dist");
  const archive = `factory-${release}.tar.gz`;
  await mustRun("conferir o SHA-256", "sha256sum", ["-c", `${archive}.sha256`], dist);
  const compare = ["scripts/release/compare.ts", `--version=${release}`];
  await mustRun("comparar o arquivo com a lista", process.execPath, compare, repository);

  await mkdir(installation, { mode: 0o700 });
  await mustRun("extrair a Release", "tar", ["-xzf", join(dist, archive)], installation);
  const inside = join("releases", release);
  const claudeCode = ["ci", "--omit=dev"];
  await mustRun("instalar o Claude Code", "npm", claudeCode, join(installation, inside));
  await symlink(join(inside, "factory.mjs"), program);
  await factory("setup");

  const folder = join(installation, "credentials");
  await writeFile(join(folder, "github-app.pem"), credentials.ACCEPTANCE_APP_PRIVATE_KEY, onlyMine);
  await writeFile(join(folder, "lizard-key"), credentials.LIZARD_API_KEY, onlyMine);
  // The name is the one of the model Definition.
  const login = join(folder, "claude-login");
  await mkdir(login, { mode: 0o700 });
  const { CLAUDE_CODE_OAUTH_TOKEN } = credentials;
  const settings = JSON.stringify({ env: { CLAUDE_CODE_OAUTH_TOKEN } });
  await writeFile(join(login, "settings.json"), settings, onlyMine);

  const configuration = {
    version: 1,
    definition: {
      repository: fullNameOf("shopfloor-acceptance-definition"),
      branch: "main",
      apply: "explicit",
    },
    githubApp: { id: Number(credentials.ACCEPTANCE_APP_ID), privateKey: "github-app.pem" },
    sandboxProviders: [
      {
        name: "main",
        type: "lizard",
        capacity: 1,
        key: "lizard-key",
        project: await projectOf(credentials.LIZARD_API_KEY),
      },
    ],
  };
  // Every JSON is also YAML.
  await writeFile(join(installation, "config.yaml"), JSON.stringify(configuration), onlyMine);
  await factory("config", "check");
  await factory("config", "apply");
}

export type Controller = Awaited<ReturnType<typeof startController>>;

/** Returns when it is ready. It may be started again after its end. */
export async function startController() {
  const log = openSync(controllerLog, "a", 0o600);
  const before = (await readFile(controllerLog, "utf8")).length;
  // It ends with this process, even when someone cancels the job: alive, it could go on creating Sandboxes.
  const child = spawn("setpriv", ["--pdeathsig", "KILL", program, "run"], {
    cwd: installation,
    env: environment,
    stdio: ["ignore", log, log],
  });
  closeSync(log);
  const closed = once(child, "close") as Promise<[number | null]>;

  const look = async () => {
    const written = (await readFile(controllerLog, "utf8")).slice(before);
    if (written.includes('"controller-started"')) return { found: undefined };
    if (child.exitCode !== null)
      throw new Failure(`\`factory run\` saiu com o código ${child.exitCode}`, written);
    return { seen: written };
  };
  await waitFor("o Controlador partir", 300, look, 1);

  return {
    /** As in a power cut: nothing of it goes on. */
    kill: async (): Promise<void> => {
      child.kill("SIGKILL");
      await closed;
    },
    /** As the team does it: only returns when nothing else runs. */
    stop: async (): Promise<void> => {
      await factory("stop");
      const end = closed.then(([code]) => ({ found: code }));
      const code = await waitFor("o Controlador parar", 600, () => end);
      if (code !== 0) throw new Failure(`\`factory run\` saiu com o código ${code}`);
    },
  };
}
