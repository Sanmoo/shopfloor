import { mkdtemp, rename } from "node:fs/promises";
import { join, posix } from "node:path";
import type { ChangeAroundActivity } from "@factory/execution/api/change-around-activity";
import {
  changeAroundActivityContractTests,
  type CommitFiles,
} from "@factory/execution/api-test/change-around-activity";
import type { Change } from "../../src/domain/change.ts";
import { commitOnly, git } from "../git.ts";
import { engineeringFor, w1 } from "./engineering.ts";
import { sandboxesOf } from "./sandboxes.ts";

changeAroundActivityContractTests("real", async (t) => {
  const place = await engineeringFor(t);
  const { state, provider, database, folderOf, sandboxOperation, sandboxSituation, clock } = place;
  const { path } = await place.publish("acme/shop", 777);
  await place.register(w1);
  place.module().start();
  const { answered, inside, vanish } = sandboxesOf(place);

  const changeOf = () =>
    JSON.parse(String(database.read.one("SELECT document FROM changes")!["document"])) as Change;
  /** In the Installation, by a reference of the unit. */
  async function keep(files: CommitFiles): Promise<string> {
    const made = await commitOnly(folderOf(777), "refs/made", files);
    await git(folderOf(777), ["update-ref", `refs/units/${w1}/${made}`, made]);
    return made;
  }
  /** `begin`: what the agent runs before it writes. */
  const commit = async (
    sandbox: string,
    checkout: string,
    files: Readonly<Record<string, string>>,
    begin = "true",
  ) => {
    const write = Object.entries(files).map(([name, text]) => `printf %s '${text}' > '${name}'`);
    const steps = [begin, "git rm -rfq --ignore-unmatch .", ...write, "git add -A"];
    const script = [...steps, "git commit --quiet -m work", "git rev-parse HEAD"].join(" && ");
    return await inside(script, sandbox, checkout);
  };
  const change = (): ChangeAroundActivity => {
    const real = place.module().changeAroundActivity;
    return {
      ...real,
      prepare: (request) => answered(real.prepare(request)),
      inspect: (request) => answered(real.inspect(request)),
      preserve: (request) => answered(real.preserve(request)),
    };
  };
  let sandboxes = 0;
  return {
    async open() {
      (await place.restart()).start();
      return change();
    },
    activity: { unit: w1, run: "r1", position: "0", attempt: 1 },
    moveTarget: async ({ code, declaration }) => {
      const declared = Object.entries(declaration ?? {}).map(
        ([name, file]) => [`.factory/${name}`, file] as const,
      );
      return await commitOnly(path, "refs/heads/main", {
        ...code,
        ...Object.fromEntries(declared),
      });
    },
    async commit(files) {
      if (changeOf().identity === null) await place.bring(w1);
      return { unit: w1, repository: "acme/shop", commit: await keep(files) };
    },
    async keepPoint(files) {
      const made = await keep(files);
      const point = JSON.stringify({ commit: made, isEmergency: false, refusal: null });
      const sql =
        "UPDATE changes SET document = json_insert(document, '$.occurrences[0].points[#]', json(?))";
      database.transaction((db) => db.run(sql, point));
      return made;
    },
    folder: () => mkdtemp(join(place.directory, "..", "copy-")),
    async sandbox() {
      const resource = `S${(sandboxes += 1)}`;
      sandboxOperation.open(resource);
      sandboxSituation.situations.set(resource, { kind: "alive" });
      return resource;
    },
    readIn: (sandbox, file) =>
      inside(`cat '${posix.basename(file)}'`, sandbox, posix.dirname(file)),
    writeIn: async (sandbox, file, text) => {
      await inside(`printf %s '${text}' > '${posix.basename(file)}'`, sandbox, posix.dirname(file));
    },
    commitIn: (sandbox, checkout, files) => commit(sandbox, checkout, files),
    // The name of the branch stays: only the history is of another start.
    commitAloneIn: (sandbox, checkout, files) =>
      commit(
        sandbox,
        checkout,
        files,
        'branch=$(git branch --show-current) && git checkout --quiet --orphan alone && git branch --quiet -D "$branch" && git branch -m "$branch"',
      ),
    async silence(sandbox) {
      sandboxOperation.disconnect(sandbox);
      sandboxSituation.situations.set(sandbox, { kind: "verifying" });
    },
    async answersAgain(sandbox) {
      sandboxOperation.reconnect(sandbox);
      sandboxSituation.situations.set(sandbox, { kind: "alive" });
    },
    vanish: async (sandbox) => vanish(sandbox),
    refuse: async (sandbox) => sandboxOperation.end(sandbox),
    async cannotRead() {
      state.isDown = true;
      provider.trouble({ kind: "dropped" }, { bucket: "graphql", times: 1 });
      // Its copy too, if there is one.
      await rename(folderOf(777), `${folderOf(777)}-away`).catch(() => undefined);
    },
    async readsAgain() {
      state.isDown = false;
      await clock.advance(120_000);
      await rename(`${folderOf(777)}-away`, folderOf(777)).catch(() => undefined);
    },
    endUnit: async () => {
      await place.module().workUnits.end({ unit: w1, endedAt: "2026-12-26T11:00:00.000Z" });
    },
  };
});
