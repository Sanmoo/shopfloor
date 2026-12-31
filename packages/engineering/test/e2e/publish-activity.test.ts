import {
  type PublishActivitySetup,
  publishActivityContractTests,
} from "@factory/execution/api-test/publish-activity";
import { afterAll, assert, type TestContext, vi } from "vitest";
import { publicationsIn } from "../../src/adapters/records.ts";
import { publicationId, toCheck } from "../../src/domain/publication.ts";
import { addPullRequest } from "../doubles/github.ts";
import { git } from "../git.ts";
import { programOf, w1 } from "./engineering.ts";
import { branch, working } from "./working.ts";

const activity = { unit: w1, run: "r1", position: "1", attempt: 1 };
const ref = `refs/heads/${branch}`;

/** A version of W1 is accepted, with the real `git`. The cases share it, because it is slow: each one begins with nothing published. */
let shared: Awaited<ReturnType<typeof acceptedOnce>> | undefined;
const cleanings: (() => unknown)[] = [];
async function acceptedOnce() {
  const t = { onTestFinished: (clean: () => unknown) => void cleanings.unshift(clean) };
  const world = await working(t as unknown as TestContext);
  world.workAuthorization.units.set(w1, { run: "r1", answer: { kind: "yes" } });
  const version = await world.commit("c1");
  assert.equal((await world.inspect(1)).kind, "acceptable");
  const [shop] = world.state.repositories;
  const path = await world.provider.repository(shop!.name);
  return { ...world, version, path, shop: shop! };
}
afterAll(async () => {
  await shared?.expectSound();
  for (const clean of cleanings) await clean();
});

publishActivityContractTests("real", async (): Promise<PublishActivitySetup> => {
  // Inside a case: the sandbox of the agent goes away with it, and nobody needs it any more.
  const place = (shared ??= await acceptedOnce());
  const { state, shop, path, database, clock, provider, run, version, logged } = place;
  await place.restart();
  database.transaction((db) => {
    for (const table of ["publications", "pull_requests"]) db.run(`DELETE FROM ${table}`);
  });
  shop.pullRequests.length = 0;
  state.repositories = [shop];
  await git(path, ["update-ref", "-d", ref]);

  const pushes = () => run.mock.calls.filter(([command]) => programOf(command) === "push").length;
  const requests = () =>
    provider.calls.filter(({ request }) => request.startsWith("POST /repos/")).length;
  const before = { pushes: pushes(), requests: requests() };
  const publishActivity = {
    request: (what: PublishActivitySetup["first"]) => place.module().publishActivity.request(what),
    state: (what: typeof activity) => place.module().publishActivity.state(what),
  };
  let attempt = 1;
  const kindNow = async () => (await publishActivity.state({ ...activity, attempt })).kind;
  /** The work loop runs `git` for real, and the clock goes on until the answer is this one. */
  const until = (check: () => Promise<boolean>, ms: number) =>
    vi.waitFor(
      async () => {
        await clock.advance(ms);
        assert(await check());
      },
      { timeout: 9_000, interval: 2 },
    );

  return {
    open: async () => {
      await place.restart();
      return publishActivity;
    },
    first: { ...activity, request: 1, version, title: "Um título", body: "Um texto", show: [] },
    async become(kind) {
      const rows = database.read.all("SELECT document FROM publications");
      attempt = JSON.parse(String(rows[0]!["document"])).asked.attempt as number;
      const module = await place.restart();
      if (kind === "uncertain") {
        provider.trouble({ kind: "late", ms: 16_000 }, { bucket: "core", times: 1 });
        module.start();
        await until(async () => shop.pullRequests.length === 1, 0);
        // From here on, nobody can read it.
        state.repositories = [];
      } else {
        const isStuck = (await kindNow()) === "unresolved";
        if (kind !== "unresolved") state.repositories = [shop];
        if (kind === "held") addPullRequest(shop, { head: branch });
        if (kind === "refused") state.fates.push("refused");
        if (kind === "no-effect") shop.pullRequests.length = 0;
        const inTheWay = shop.pullRequests.findIndex(({ author }) => author?.login === "ana");
        if (kind === "done" && inTheWay >= 0) shop.pullRequests.splice(inTheWay, 1);
        if (isStuck) publicationsIn(database, clock).update(publicationId(activity), toCheck);
        module.start();
      }
      // The steps that go by at once count as one, and the last of them is after 12 h 40 min.
      const seconds = kind === "unresolved" ? 13 * 3600 : 5;
      await until(async () => (await kindNow()) === kind, seconds * 1000);
      await place.restart();
      logged.length = 0;
    },
    sent: async () => [
      ...Array<string>(pushes() - before.pushes).fill("branch"),
      ...Array<string>(requests() - before.requests).fill("pull-request"),
    ],
  };
});
