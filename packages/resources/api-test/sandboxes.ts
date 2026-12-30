import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { Sandboxes } from "../src/api/sandboxes.ts";
import type { Owner, Reason, ReasonCode } from "../src/api/types.ts";

type Request = Parameters<Sandboxes["request"]>[0];
type Answer = Awaited<ReturnType<Sandboxes["request"]>>;

/** What is wrong in the provider, or with its key. */
export type Trouble = Extract<
  ReasonCode,
  | "provider-silent"
  | "provider-limit"
  | "key-missing"
  | "other-account"
  | "key-refused"
  | "provider-failure"
  | "invalid-request"
>;

/** Longer than a sandbox has to open, and to end after that. */
const tooLong = 4 * 60;

/** W1 has the slot `s1` in the provider `main`, which has the preparation 1 of the image `m1` ready. */
export type SandboxesSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<Sandboxes>;
  /** Everything that is due now is done, and the clock does not move. */
  settle: () => Promise<void>;
  /** The clock moves, and everything that becomes due meanwhile is done. */
  pass: (seconds: number) => Promise<void>;
  /** The program inside the sandboxes that are created from now on never answers. */
  silenceProgram: () => void;
  /** The sandbox that is created next exists, and the answer of the provider is lost. */
  loseCreation: () => void;
  /** The sandboxes disappear from the provider, and the Factory did not ask for it. */
  removeSandboxes: () => void;
  /** From now on, this is wrong. */
  trouble: (trouble: Trouble) => void;
  /** The Installation begins to stop. */
  stop: () => void;
  /** The slot `s1` ends. */
  endSlot: () => Promise<void>;
  /** The preparation 2 of `m1` is ready, and takes the place of the first. */
  changeImage: () => void;
  /** How many sandboxes were created in the provider. */
  created: () => number;
  /** Engineering lets go of the progress in the sandbox. */
  releasePreservation: (resource: string) => Promise<void>;
  /** Whether a sandbox runs in the provider. */
  isRunning: () => boolean;
};

const ownerOf = (unit: string): Owner => ({ type: "work", unit });
const r1: Request = {
  id: "r1",
  owner: ownerOf("W1"),
  slot: "s1",
  image: { image: "m1", preparation: 1 },
};

const texts = {
  creating: "A Sandbox está sendo criada.",
  withheld: "A Instalação está parando.",
  "previous-not-ceased": "A Sandbox anterior deste Dono ainda não teve o fim confirmado.",
  "provider-silent": "O provedor não respondeu.",
  "provider-limit": "O provedor recusou por cota, crédito ou armazenamento.",
  "key-missing": "O arquivo da chave do Provedor main falta ou não é privado.",
  "other-account": "A chave do Provedor main é de outra conta.",
  "key-refused": "O Provedor main recusou a chave.",
  "provider-failure": "O provedor falhou.",
  "not-operable": "A Sandbox nasceu e não respondeu no prazo.",
  recovered: "A criação ficou sem resposta. A Sandbox foi encontrada e encerrada.",
  vanished: "A Sandbox não existe mais.",
  "invalid-request": "O provedor recusou o pedido como inválido.",
} as const satisfies Partial<Record<ReasonCode, string>>;

/** The reasons that an answer may have, as they are of the provider `main`. */
export const sandboxReason = (code: keyof typeof texts): Reason => ({ code, text: texts[code] });
const wait = (code: keyof typeof texts): Answer => ({ kind: "wait", reason: sandboxReason(code) });

/** Asks, lets everything that is due happen, and asks again. */
async function askTwice({ open, settle }: SandboxesSetup): Promise<Answer> {
  const sandboxes = await open();
  assert.deepEqual(await sandboxes.request(r1), wait("creating"));
  await settle();
  return await sandboxes.request(r1);
}

/** `r1` was offered. */
async function offered(setup: SandboxesSetup) {
  const answer = await askTwice(setup);
  assert(answer.kind === "ready");
  const { resource } = answer;
  return { sandboxes: await setup.open(), resource };
}

const waitsWith = (code: Trouble) => async (setup: SandboxesSetup) => {
  setup.trouble(code);
  const answer = await askTwice(setup);
  assert.deepEqual(answer, wait(code));
  return answer;
};

export const sandboxesContractTests = contractTests<Sandboxes, SandboxesSetup>(
  "sandboxes",
  "provided",
  {
    request: {
      ready: {
        "the same `id` after `wait`, and again": async (setup) => {
          const answer = await askTwice(setup);
          assert.deepEqual(await (await setup.open()).request(r1), answer);
          return answer;
        },
        "after a restart in the middle": async ({ open, settle, created }) => {
          await (await open()).request(r1);
          const reopened = await open();
          await settle();
          const answer = await reopened.request(r1);
          assert.equal(created(), 1);
          return answer;
        },
        "asked twice at the same time, one sandbox": async ({ open, settle, created }) => {
          const sandboxes = await open();
          const asked = await Promise.all([sandboxes.request(r1), sandboxes.request(r1)]);
          assert.deepEqual(asked, [wait("creating"), wait("creating")]);
          await settle();
          const answers = await Promise.all([sandboxes.request(r1), sandboxes.request(r1)]);
          assert.deepEqual(answers[0], answers[1]);
          assert.equal(created(), 1);
          return answers[0];
        },
      },
      wait: {
        "it is being created": async ({ open }) => {
          const sandboxes = await open();
          await sandboxes.request(r1);
          const answer = await sandboxes.request(r1);
          assert.deepEqual(answer, wait("creating"));
          return answer;
        },
        "the Installation is stopping": async ({ open, stop }) => {
          const sandboxes = await open();
          stop();
          const answer = await sandboxes.request(r1);
          assert.deepEqual(answer, wait("withheld"));
          return answer;
        },
        "the owner has another one": async (setup) => {
          assert.equal((await askTwice(setup)).kind, "ready");
          const answer = await (await setup.open()).request({ ...r1, id: "r2" });
          assert.deepEqual(answer, wait("previous-not-ceased"));
          return answer;
        },
        "the provider does not answer": waitsWith("provider-silent"),
        "the provider refuses by quota": waitsWith("provider-limit"),
        "the file of the key is not there": waitsWith("key-missing"),
        "the key is of another account": waitsWith("other-account"),
        "the provider refuses the key": waitsWith("key-refused"),
      },
      "image-changed": {
        "another preparation is in force": async ({ open, changeImage }) => {
          changeImage();
          return await (await open()).request(r1);
        },
        "with the request under way": async (setup) => {
          const sandboxes = await setup.open();
          setup.trouble("provider-limit");
          await sandboxes.request(r1);
          setup.changeImage();
          await setup.settle();
          assert.equal(setup.created(), 0);
          return await sandboxes.request(r1);
        },
      },
      "slot-unusable": {
        "it was never granted": async ({ open }) =>
          await (await open()).request({ ...r1, id: "r3", slot: "s9" }),
        "it ended with the request under way, also before anything else happens": async (setup) => {
          const sandboxes = await setup.open();
          await sandboxes.request(r1);
          await setup.endSlot();
          assert.equal((await sandboxes.request(r1)).kind, "slot-unusable");
          await setup.settle();
          assert.equal(setup.created(), 0);
          return await sandboxes.request(r1);
        },
      },
      failed: {
        "the provider fails": async (setup) => {
          setup.trouble("provider-failure");
          const answer = await askTwice(setup);
          assert.deepEqual(answer, { kind: "failed", reason: sandboxReason("provider-failure") });
          return answer;
        },
        "the sandbox does not open in its time, and another request may have one": async (
          setup,
        ) => {
          setup.silenceProgram();
          assert.deepEqual(await askTwice(setup), wait("creating"));
          await setup.pass(tooLong);
          const sandboxes = await setup.open();
          const answer = await sandboxes.request(r1);
          assert.deepEqual(answer, { kind: "failed", reason: sandboxReason("not-operable") });
          assert.deepEqual(await sandboxes.request({ ...r1, id: "r2" }), wait("creating"));
          return answer;
        },
        "a creation without an answer, found after 10 seconds, and only after its end": async (
          setup,
        ) => {
          setup.loseCreation();
          assert.deepEqual(await askTwice(setup), wait("creating"));
          await setup.pass(10);
          assert.deepEqual(await (await setup.open()).request(r1), wait("creating"));
          await setup.pass(60);
          const answer = await (await setup.open()).request(r1);
          assert.deepEqual(answer, { kind: "failed", reason: sandboxReason("recovered") });
          assert.equal(setup.created(), 1);
          return answer;
        },
        "it was ready, and is gone": async (setup) => {
          assert.equal((await askTwice(setup)).kind, "ready");
          setup.removeSandboxes();
          const sandboxes = await setup.open();
          await setup.settle();
          const answer = await sandboxes.request(r1);
          assert.deepEqual(answer, { kind: "failed", reason: sandboxReason("vanished") });
          return answer;
        },
      },
      rejected: {
        "the provider says that the request is wrong": async (setup) => {
          setup.trouble("invalid-request");
          const answer = await askTwice(setup);
          assert.deepEqual(answer, { kind: "rejected", reason: sandboxReason("invalid-request") });
          return answer;
        },
      },
      conflict: {
        "the `id` is of another owner, slot or image": async ({ open }) => {
          const sandboxes = await open();
          await sandboxes.request(r1);
          const others = [
            { owner: ownerOf("W2") },
            { slot: "s2" },
            { image: { image: "m2", preparation: 1 } },
          ];
          for (const other of others) {
            assert.equal((await sandboxes.request({ ...r1, ...other })).kind, "conflict");
          }
          return await sandboxes.request({ ...r1, image: { image: "m1", preparation: 2 } });
        },
      },
    },
    releaseUse: {
      released: {
        "with the preservation open, the sandbox goes on, also when it is repeated": async (
          setup,
        ) => {
          const { sandboxes, resource } = await offered(setup);
          await sandboxes.releaseUse({ resource });
          await setup.settle();
          assert.isTrue(setup.isRunning());
          const answer = await (await setup.open()).releaseUse({ resource });
          await setup.settle();
          assert.isTrue(setup.isRunning());
          return answer;
        },
        "it was the last protection, and the sandbox ends": async (setup) => {
          const { sandboxes, resource } = await offered(setup);
          await setup.releasePreservation(resource);
          await setup.settle();
          assert.isTrue(setup.isRunning());
          const answer = await sandboxes.releaseUse({ resource });
          await setup.settle();
          assert.isFalse(setup.isRunning());
          return answer;
        },
      },
    },
  },
);

/** `answers`: what a request gets, by its `id`. Without one it is `ready`. A promise makes it late. `released`: the sandboxes whose use was released. */
export type SandboxesControls = {
  readonly answers: Map<string, Answer | Promise<Answer>>;
  readonly released: Set<string>;
};

export function sandboxesStandIn(): Sandboxes & SandboxesControls {
  const answers: SandboxesControls["answers"] = new Map();
  const kept = new Map<string, string>();
  const offered = new Set<string>();
  const released: SandboxesControls["released"] = new Set();
  return {
    answers,
    released,
    async request({ id, owner, slot, image: { image, preparation } }) {
      const content = JSON.stringify([owner.unit, slot, image, preparation]);
      if ((kept.get(id) ?? content) !== content) return { kind: "conflict" };
      kept.set(id, content);
      const answer = (await answers.get(id)) ?? { kind: "ready", resource: `sandbox-of-${id}` };
      if (answer.kind === "ready") offered.add(answer.resource);
      return answer;
    },
    async releaseUse({ resource }) {
      if (!offered.has(resource)) throw new Error(`there was never a sandbox ${resource}`);
      released.add(resource);
      return { kind: "released" };
    },
  };
}
