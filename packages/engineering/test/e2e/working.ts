import { assert, type TestContext, vi } from "vitest";
import type { Change } from "../../src/domain/change.ts";
import { commitOnly, type InGit, refsOf } from "../git.ts";
import { engineeringFor, w1 } from "./engineering.ts";
import { sandboxesOf } from "./sandboxes.ts";

export const activity = { unit: w1, run: "r1", position: "0", attempt: 1 };
const request = { ...activity, sandbox: "S1", mayModify: true };
type Request = typeof request;
export const branch = "factory/42-9f3a1c2e";

/** An agent of W1 has the code of `main`, of `acme/shop`, in S1. */
export async function workingIn(
  place: Awaited<ReturnType<typeof engineeringFor>>,
  files: Record<string, InGit> = { "code.txt": "a1\n" },
) {
  const { path } = await place.publish("acme/shop", 777);
  const all = { ...files, ".factory/Dockerfile": "FROM debian:13\n" };
  const start = await commitOnly(path, "refs/heads/main", all);
  await place.register(w1);
  place.module().start();
  const sandboxes = sandboxesOf(place);
  const { answered, inside } = sandboxes;
  assert("commit" in (await place.bring(w1)));
  const prepare = (other: Partial<Request> = {}) =>
    answered(place.module().changeAroundActivity.prepare({ ...request, ...other }));
  assert.equal((await prepare()).kind, "ready");
  return {
    ...place,
    ...sandboxes,
    start,
    prepare,
    inspect: (delivery: number, other: Partial<Request> = {}) =>
      answered(place.module().changeAroundActivity.inspect({ ...request, ...other, delivery })),
    /** Nothing else runs there, and an agent worked since the last delivery that was accepted. */
    preserve: (
      cessation = 1,
      other: Partial<Request> & { final?: boolean; nothingRan?: boolean } = {},
    ) =>
      answered(
        place.module().changeAroundActivity.preserve({
          ...request,
          final: true,
          nothingRan: false,
          ...other,
          cessation,
        }),
      ),
    /** The agent asks for it, with its commits until now. The clock stays, because the answer has a deadline. */
    requestPreservation: (call: string) =>
      place.module().changeTools.requestPreservation({ ...activity, sandbox: "S1", call }),
    /** The agent changes a file, and makes a commit with all that there is. */
    commit: async (text: string, options = "") =>
      await inside(
        `echo ${text} > code.txt; git add -A 2> ../out; git commit --quiet ${options} -m ${text}; git rev-parse HEAD`,
      ),
    /** The last version that was accepted goes to GitHub, and its pull request is opened. Answers it. */
    publish: async () => {
      const { workAuthorization, versionsOf } = place;
      workAuthorization.units.set(w1, { run: "r1", answer: { kind: "yes" } });
      const asked = { ...activity, position: "1" };
      const texts = { title: "Aceitar cartão", body: "Texto", show: [] };
      const version = versionsOf(w1).at(-1)!;
      await place.module().publishActivity.request({ ...asked, ...texts, request: 1, version });
      return await vi.waitFor(
        async () => {
          const answer = await place.module().publishActivity.state(asked);
          assert(answer.kind === "done", answer.kind);
          return answer.pullRequest;
        },
        { timeout: 9_000, interval: 5 },
      );
    },
    keptIn: async (commit: string) =>
      (await refsOf(place.folderOf(777))).includes(`refs/units/${w1}/${commit} ${commit}`),
    changeOf: () =>
      JSON.parse(
        String(
          place.database.read.one("SELECT document FROM changes WHERE id = ?", w1)!["document"],
        ),
      ) as Change,
    /** What is in the folder: the kind, the mode, the place of each link and the content of each file. `without`: a folder. */
    filesIn: async (sandbox: string, without = ".git") => {
      const all = `find . \\( -path ./.git -o -path './${without}' \\) -prune -o`;
      return await inside(
        `{ ${all} ! -type d -printf '%p %y %m %l\\n'; ${all} -type f -exec sha1sum {} +; } | LC_ALL=C sort`,
        sandbox,
      );
    },
  };
}
export const working = async (t: TestContext, files?: Record<string, InGit>) =>
  await workingIn(await engineeringFor(t), files);
export type Working = Awaited<ReturnType<typeof working>>;
