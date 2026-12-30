import { assert, expect, test } from "vitest";
import { liveBindingsStandIn } from "../../api-test/live-bindings.ts";
import { changed } from "../domain/example.ts";
import { c1, c2, commandOf, d1, d2, damage, newInstallation } from "./installation.ts";

const configured = (...references: string[]) => ({ references, sandboxProviders: [] });
const current = configured("github-app.pem");

/** D1 cites `claude-login` and `logs-mcp`; D2, only the first one. D2 is applied, and W1 still uses D1. */
async function installation() {
  const place = newInstallation();
  const { commits, neighbors, create } = place;
  commits[c2] = changed("factory.yaml", ", credential: logs-mcp", "");
  const { application } = create();
  for (const [number, commit] of [c1, c2].entries()) {
    const answer = await application.apply({ command: commandOf(number), commit });
    assert(answer.kind === "applied", JSON.stringify(answer));
  }
  neighbors.liveBindings.steering.bind("acme/app#41 (w1)", d1);
  return place;
}

test("a credential that a version in use cites cannot become reserved", async () => {
  const { neighbors, create } = await installation();
  neighbors.liveBindings.steering.bind("acme/app#42 (w2)", d2);
  // Another module that also has units.
  const retrospective = liveBindingsStandIn();
  retrospective.bind("Retro 7", d2);
  Object.assign(neighbors.liveBindings, { retrospective });
  const { validation } = create();
  const problem = { code: "reserved-credential", path: null, line: null };

  const old = await validation.validate({
    candidate: configured("another-key", "github-app.pem", "logs-mcp"),
    current,
  });
  expect(old).toEqual({
    kind: "incompatible",
    problems: [
      {
        ...problem,
        message: `A Definição \`${d1}\` cita \`logs-mcp\`, que passaria a ser da própria Factory.`,
        fix: expect.stringContaining("`logs-mcp`"),
        affected: ["acme/app#41 (w1)"],
      },
    ],
  });

  const both = await validation.validate({
    candidate: configured("claude-login", "logs-mcp"),
    current,
  });
  expect(both).toMatchObject({
    kind: "incompatible",
    problems: [
      {
        message: expect.stringMatching(`${d2}.*claude-login`),
        affected: ["acme/app#42 (w2)", "Retro 7"],
      },
      { message: expect.stringMatching(`${d1}.*claude-login`), affected: ["acme/app#41 (w1)"] },
      { message: expect.stringMatching(`${d1}.*logs-mcp`), affected: ["acme/app#41 (w1)"] },
    ],
  });
});

test("a damaged copy only matters when a reference becomes reserved", async () => {
  const place = await installation();
  damage(place, c1, "factory.yaml");
  const { validation } = place.create();

  expect(await validation.validate({ candidate: configured("another-key"), current })).toEqual({
    kind: "inconclusive",
    reason: `A cópia da Definição \`${d1}\` está estragada. Rode \`factory definition check ${c1}\` e tente de novo`,
  });
  // What the other version cites is already enough to refuse it.
  expect(
    await validation.validate({ candidate: configured("claude-login"), current }),
  ).toMatchObject({ kind: "incompatible", problems: [{ affected: [] }] });
  damage(place, c2, "factory.yaml");
  expect(
    await place.create().validation.validate({ candidate: configured("another-key"), current }),
  ).toMatchObject({ reason: expect.stringMatching(`${c2}.*de novo\\. A cópia.*${c1}.*de novo$`) });
  // As a change of only `pollingSeconds`, or of a reference that is no longer reserved. From now on, every read throws.
  place.writes.last = place.writes.done;
  for (const candidate of [current, configured()]) {
    expect(await validation.validate({ candidate, current })).toEqual({ kind: "compatible" });
  }
});

test("without an applied Definition, the first Configuration reserves what it wants", async () => {
  const { validation } = newInstallation().create();
  const candidate = configured("claude-login", "github-app.pem");
  expect(await validation.validate({ candidate, current: null })).toEqual({ kind: "compatible" });
});
