import { join } from "node:path";
import { expect, test } from "vitest";
import type { InvocationContext } from "../../../src/application/agent-port.ts";
import { begin, piFolders, put, readyPi } from "./pi.ts";

const everything: Partial<InvocationContext> = {
  code: [
    { repository: "acme/shop", path: "/workspace/shop", commit: "4f2a9c1" },
    { repository: "acme/docs", path: "/workspace/docs", commit: "77b0e52" },
  ],
  recovery: [{ code: "sandbox-changed", text: "The sandbox is a new one." }],
  unanswered: [{ tool: "bash" }],
  interrupted: [{ agent: "reviewer" }],
  returned: "The tests fail.\nFix them.",
};

/** What the model gets as the message of a turn. */
async function received(...message: Parameters<typeof begin>) {
  const { turn, requests } = await readyPi();
  await turn([], begin(...message));
  const sent = requests[0]?.at(-1)?.content;
  return typeof sent === "string"
    ? sent
    : sent?.map((block) => "text" in block && block.text).join();
}

test("the first message has the task and what only the Factory knows", async () => {
  expect(await received("Fix the bug.", everything)).toBe(`Fix the bug.

---
The factory adds:
- Code of acme/shop: /workspace/shop, at commit 4f2a9c1
- Code of acme/docs: /workspace/docs, at commit 77b0e52
- Inputs: /workspace/inputs/i1
- The sandbox is a new one.
- bash got no answer, and it may have had an effect. Check before you repeat it.
- The delegation to reviewer was interrupted. Delegate again if you still need it.

The tests fail.
Fix them.`);
  expect(await received("Fix the bug.")).toBe(`Fix the bug.

---
The factory adds:
- Inputs: /workspace/inputs/i1`);
});

test("the message of a resumed session only tells what happened", async () => {
  expect(await received("Fix the bug.", { ...everything, kind: "resumed" }))
    .toBe(`The previous process of this task stopped. Continue from where it was.
- The sandbox is a new one.
- bash got no answer, and it may have had an effect. Check before you repeat it.
- The delegation to reviewer was interrupted. Delegate again if you still need it.

The tests fail.
Fix them.`);
  expect(await received("Fix the bug.", { kind: "resumed" })).toBe(
    "The previous process of this task stopped. Continue from where it was.",
  );
});

test("another turn has only the text of the return", async () => {
  const { turn, requests } = await readyPi();
  await turn([], { kind: "correct", text: "The result has no summary." });
  expect(requests[0]?.at(-1)?.content).toEqual([
    { type: "text", text: "The result has no summary." },
  ]);
});

test("a prompt that begins with a skill of the agent has its content", async () => {
  const folders = await piFolders();
  await put(folders.skills, {
    "plan/SKILL.md": "---\nname: plan\ndescription: Plans\n---\nThink.",
  });
  const { turn, requests } = await readyPi({}, { folders });
  await turn([], begin("/skill:plan\nFix the bug."));
  const folder = join(folders.skills, "plan");
  expect(requests[0]?.at(-1)?.content).toEqual([
    {
      type: "text",
      text: `<skill name="plan" location="${folder}/SKILL.md">
References are relative to ${folder}.

Think.
</skill>

Fix the bug.

---
The factory adds:
- Inputs: /workspace/inputs/i1`,
    },
  ]);

  // Only the prompt of the Definition may do it.
  await turn([], { kind: "correct", text: "/skill:plan now" });
  expect(requests[1]?.at(-1)?.content).toEqual([
    { type: "text", text: "Task:\n\n/skill:plan now" },
  ]);
});

test("no other text begins with a slash", async () => {
  expect(await received("/skill:other Fix the bug.")).toMatch(/^Task:\n\n\/skill:other Fix/);
  expect(await received("\n/compact")).toMatch(/^Task:\n\n\n\/compact\n/);
});
