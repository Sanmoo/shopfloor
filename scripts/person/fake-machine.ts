import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";

export interface GhCall {
  readonly args: readonly string[];
  readonly stdin: string;
}

export interface FakeMachine {
  readonly home: string;
  /** The only folder in PATH. */
  readonly bin: string;
  /** Where the script keeps the local copies. */
  readonly copies: string;
  ghCalls(): GhCall[];
  claudeRan(subcommand: string): boolean;
  /** The `gh` subcommands, such as `secret set`, that fail from now on. */
  breakGh(...subcommands: readonly string[]): void;
}

export interface FakeAccount {
  /** Name and visibility of the repositories of the account. */
  repositories?: Record<string, "PUBLIC" | "PRIVATE">;
  secrets?: readonly string[];
}

export const threeRepositories = {
  "shopfloor-acceptance": "PUBLIC",
  "shopfloor-acceptance-definition": "PRIVATE",
  "shopfloor-proofs": "PRIVATE",
} as const;

/** The subcommands the script uses, with the flags and the output that `gh` documents. */
const gh = `
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const stdin = readFileSync(0, "utf8");
appendFileSync(import.meta.dirname + "/gh.log", JSON.stringify({ args, stdin }) + "\\n");
const state = JSON.parse(readFileSync(import.meta.dirname + "/state.json", "utf8"));
const command = args.slice(0, 2).join(" ");
const fail = (why) => { console.error(why); process.exit(1); };
if (state.broken.includes(command)) fail("HTTP 500: " + command);
if (command === "repo list") {
  console.log(JSON.stringify(Object.entries(state.repositories).map(([name, visibility]) => ({ name, visibility }))));
} else if (command === "repo create") {
  const name = args[2].split("/")[1];
  if (state.repositories[name]) fail("Name already exists on this account");
  state.repositories[name] = args.includes("--public") ? "PUBLIC" : "PRIVATE";
} else if (command === "secret list") {
  console.log(JSON.stringify(state.secrets.map((name) => ({ name }))));
} else if (command === "secret set") {
  state.secrets.push(args[2]);
} else fail("unknown command");
writeFileSync(import.meta.dirname + "/state.json", JSON.stringify(state));
`;

/**
 * Points PATH and HOME of this process to a temporary folder. PATH holds nothing else, so no real program can be
 * reached by accident.
 */
export function fakeMachine(
  t: TestContext,
  { repositories = threeRepositories, secrets = [] }: FakeAccount = {},
): FakeMachine {
  const root = mkdtempSync(join(tmpdir(), "person-"));
  const bin = join(root, "bin");
  const home = join(root, "home");
  mkdirSync(bin);
  mkdirSync(home);
  const program = (name: string, code: string): void => {
    writeFileSync(join(bin, name), `#!${process.execPath}\n${code}`);
    chmodSync(join(bin, name), 0o755);
  };
  program("gh", gh);
  program(
    "claude",
    `import { appendFileSync } from "node:fs";
appendFileSync(import.meta.dirname + "/claude.log", process.argv[2] + "\\n");`,
  );
  program("xdg-open", "");
  const statePath = join(bin, "state.json");
  writeFileSync(statePath, JSON.stringify({ repositories, secrets, broken: [] }));
  writeFileSync(join(bin, "gh.log"), "");
  writeFileSync(join(bin, "claude.log"), "");

  const { PATH, HOME } = process.env;
  process.env["PATH"] = bin;
  process.env["HOME"] = home;
  t.after(() => {
    process.env["PATH"] = PATH;
    process.env["HOME"] = HOME;
    rmSync(root, { recursive: true });
  });
  return {
    home,
    bin,
    copies: join(home, ".config/shopfloor-acceptance"),
    ghCalls: () =>
      readFileSync(join(bin, "gh.log"), "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line) as GhCall),
    claudeRan: (subcommand) =>
      readFileSync(join(bin, "claude.log"), "utf8").split("\n").includes(subcommand),
    breakGh: (...subcommands) => {
      const state = JSON.parse(readFileSync(statePath, "utf8")) as object;
      writeFileSync(statePath, JSON.stringify({ ...state, broken: subcommands }));
    },
  };
}
