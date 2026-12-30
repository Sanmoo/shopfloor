import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { Images } from "../src/api/images.ts";
import type {
  ContractItem,
  DeclarationFile,
  ImagePreparation,
  Owner,
  Reason,
  ReasonCode,
  Refusal,
} from "../src/api/types.ts";

type Request = Parameters<Images["obtain"]>[0];
type Answer = Awaited<ReturnType<Images["obtain"]>>;

/** What is wrong in the provider, or with its key. */
export type Trouble = Extract<
  ReasonCode,
  "provider-silent" | "provider-limit" | "key-missing" | "other-account" | "key-refused"
>;

/** What goes wrong from now on. `machine disappears`: the one that runs now. */
export type Defect =
  | "script fails"
  | "script never ends"
  | "docker fails"
  | "no machine is created"
  | "no machine answers"
  | "machine disappears";

const minute = 60;
/** The script prints this when it fails, and the Docker that does not serve. */
export const printed = "the first line\n".padEnd(20 * 1024, ".");
/** Of what was printed, only the end. */
const lastOfPrinted = printed.slice(-16 * 1024);
/** What a construction takes, and then a verification, with the instances of both. */
export const constructionSeconds = 3 * minute;
export const verificationSeconds = 4 * minute;
const wholeSeconds = 10 * minute;

/** W1 has the only slot, `s1`, in the provider `main`, which has no image. */
export type ImagesSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<Images>;
  /** The clock moves, and everything that becomes due meanwhile is done. */
  pass: (seconds: number) => Promise<void>;
  /** From now on, this is wrong. */
  trouble: (trouble: Trouble) => void;
  breaks: (defect: Defect) => void;
  /** The Installation begins to stop. */
  stop: () => void;
  /** The slot `s1` ends, and W2 gets `s2`. */
  passSlot: () => Promise<void>;
  /** W1 has a sandbox of that image. */
  openSandbox: (image: ImagePreparation) => Promise<void>;
  /** Somebody erases from the provider everything that was constructed. */
  eraseObjects: () => void;
  /** How many constructions began. */
  constructions: () => number;
  /** How many times the provider was asked for what was constructed. */
  readings: () => number;
};

const ownerOf = (unit: string): Owner => ({ type: "work", unit });
const file = (path: string, text: string): DeclarationFile => ({
  path,
  content: new TextEncoder().encode(text),
  executable: false,
});
const files = [file("Dockerfile", "FROM ubuntu\nCOPY setup /setup"), file("setup/a.sh", "true")];
const s1: Request = { owner: ownerOf("W1"), slot: "s1", files, supersedes: null };
const s2: Request = { ...s1, owner: ownerOf("W2"), slot: "s2" };

const texts = {
  constructing: "A imagem está sendo construída.",
  verifying: "A imagem está sendo verificada.",
  withheld: "A Instalação está parando.",
  "previous-not-ceased": "A Sandbox anterior deste Dono ainda não teve o fim confirmado.",
  "provider-silent": "O provedor não respondeu.",
  "provider-limit": "O provedor recusou por cota, crédito ou armazenamento.",
  "key-missing": "O arquivo da chave do Provedor main falta ou não é privado.",
  "other-account": "A chave do Provedor main é de outra conta.",
  "key-refused": "O Provedor main recusou a chave.",
} as const satisfies Partial<Record<ReasonCode, string>>;

/** The reasons that an answer may have, as they are of the provider `main`. */
export const imageReason = (code: keyof typeof texts): Reason => ({ code, text: texts[code] });
const wait = (code: keyof typeof texts): Answer => ({ kind: "wait", reason: imageReason(code) });

const failures = {
  "provider-failure": "O provedor falhou.",
  "not-operable": "A Sandbox nasceu e não respondeu no prazo.",
  "step-lost": "A Sandbox que preparava a imagem parou antes do fim.",
} as const satisfies Partial<Record<ReasonCode, string>>;
export const failureReason = (code: keyof typeof failures): Reason => ({
  code,
  text: failures[code],
});

/** W1 asked once, and the image is ready. */
async function prepared({ open, pass }: ImagesSetup) {
  const images = await open();
  assert.deepEqual(await images.obtain(s1), wait("constructing"));
  await pass(wholeSeconds);
  const answer = await images.obtain(s1);
  assert(answer.kind === "ready");
  return { images, answer };
}

const constructsWith = (code: Trouble) => async (setup: ImagesSetup) => {
  const images = await setup.open();
  setup.trouble(code);
  assert.deepEqual(await images.obtain(s1), wait("constructing"));
  await setup.pass(1);
  const answer = await images.obtain(s1);
  assert.deepEqual(answer, wait(code));
  assert.equal(setup.constructions(), 0);
  return answer;
};
const readsWith = (code: Trouble) => async (setup: ImagesSetup) => {
  const { images } = await prepared(setup);
  setup.trouble(code);
  const answer = await images.obtain(s1);
  assert.deepEqual(answer, wait(code));
  assert.equal(setup.constructions(), 1);
  return answer;
};

/** W1 asked once, with that defect, and the image is refused. */
async function refused({ open, pass, breaks }: ImagesSetup, defect: Defect) {
  const images = await open();
  breaks(defect);
  assert.deepEqual(await images.obtain(s1), wait("constructing"));
  await pass(40 * minute);
  const answer = await images.obtain(s1);
  assert(answer.kind === "refused");
  return { images, answer };
}
const refusesWith = (defect: Defect, refusal: Refusal) => async (setup: ImagesSetup) => {
  const { images, answer } = await refused(setup, defect);
  assert.deepEqual(answer.refusal, refusal);
  assert.equal(answer.image.preparation, 1);
  // It is not tried again.
  await setup.pass(40 * minute);
  assert.deepEqual(await images.obtain(s1), answer);
  assert.equal(setup.constructions(), 1);
  return answer;
};
const itemOf = (id: string): ContractItem => ({
  id,
  state: "met",
  found: null,
  required: "",
  detail: null,
});

/** It is said once, and the call after it tries again. */
async function failsWith(images: Images, code: keyof typeof failures): Promise<Answer> {
  const answer = await images.obtain(s1);
  assert.deepEqual(answer, { kind: "failed", reason: failureReason(code) });
  assert.equal((await images.obtain(s1)).kind, "wait");
  return answer;
}
const failsFrom = (defect: Defect, code: keyof typeof failures) => async (setup: ImagesSetup) => {
  const images = await setup.open();
  setup.breaks(defect);
  assert.deepEqual(await images.obtain(s1), wait("constructing"));
  await setup.pass(wholeSeconds);
  return await failsWith(images, code);
};

export const imagesContractTests = contractTests<Images, ImagesSetup>("images", "provided", {
  obtain: {
    ready: {
      "constructed and verified, without a second request": async (setup) => {
        const { answer } = await prepared(setup);
        assert.equal(answer.image.preparation, 1);
        assert.equal(setup.constructions(), 1);
        return answer;
      },
      "another owner, with the same files in another order, constructs nothing": async (setup) => {
        const { images, answer } = await prepared(setup);
        await setup.passSlot();
        const other = await images.obtain({ ...s2, files: files.toReversed() });
        assert.deepEqual(other, answer);
        assert.equal(setup.constructions(), 1);
        return other;
      },
      "after a restart": async (setup) => {
        const { answer } = await prepared(setup);
        assert.deepEqual(await (await setup.open()).obtain(s1), answer);
        return answer;
      },
      "each answer comes from a new reading": async (setup) => {
        const { images } = await prepared(setup);
        const before = setup.readings();
        await images.obtain(s1);
        const answer = await images.obtain(s1);
        assert.equal(setup.readings(), before + 2);
        return answer;
      },
    },
    wait: {
      "it is being constructed, and then verified": async ({ open, pass }) => {
        const images = await open();
        await images.obtain(s1);
        await pass(constructionSeconds - 1);
        assert.deepEqual(await images.obtain(s1), wait("constructing"));
        await pass(minute);
        const answer = await images.obtain(s1);
        assert.deepEqual(answer, wait("verifying"));
        return answer;
      },
      "asked twice at the same time, and again: one construction": async (setup) => {
        const images = await setup.open();
        const answers = await Promise.all([images.obtain(s1), images.obtain(s1)]);
        assert.deepEqual(answers, [wait("constructing"), wait("constructing")]);
        await setup.pass(minute);
        const answer = await images.obtain(s1);
        assert.deepEqual(answer, wait("constructing"));
        assert.equal(setup.constructions(), 1);
        return answer;
      },
      "what was constructed was erased: another preparation, with the next number": async (
        setup,
      ) => {
        const { images, answer } = await prepared(setup);
        setup.eraseObjects();
        const waiting = await images.obtain(s1);
        assert.deepEqual(waiting, wait("constructing"));
        await setup.pass(wholeSeconds);
        const { image } = answer;
        assert.deepEqual(await images.obtain(s1), {
          kind: "ready",
          image: { ...image, preparation: 2 },
        });
        assert.equal(setup.constructions(), 2);
        return waiting;
      },
      "its refusal is named: another preparation, with the next number, and only one": async (
        setup,
      ) => {
        const { images, answer } = await refused(setup, "script fails");
        const naming = { ...s1, supersedes: answer.image };
        const answers = await Promise.all([images.obtain(naming), images.obtain(naming)]);
        assert.deepEqual(answers, [wait("constructing"), wait("constructing")]);
        await setup.pass(minute);
        assert.equal(setup.constructions(), 2);
        return answers[0];
      },
      "the Installation is stopping": async ({ open, stop, constructions, pass }) => {
        const images = await open();
        stop();
        const answer = await images.obtain(s1);
        assert.deepEqual(answer, wait("withheld"));
        await pass(minute);
        assert.equal(constructions(), 0);
        return answer;
      },
      "the owner has a sandbox, and asks for another image": async (setup) => {
        const { images, answer: first } = await prepared(setup);
        await setup.openSandbox(first.image);
        const other = [file("Dockerfile", "FROM debian")];
        const answer = await images.obtain({ ...s1, files: other });
        assert.deepEqual(answer, wait("previous-not-ceased"));
        return answer;
      },
      "the provider does not answer, before the construction": constructsWith("provider-silent"),
      "the provider refuses by quota": constructsWith("provider-limit"),
      "the file of the key is not there, before the construction": constructsWith("key-missing"),
      "the key is of another account, before the construction": constructsWith("other-account"),
      "the provider refuses the key, before the construction": constructsWith("key-refused"),
      "the provider does not answer, and the image was ready": readsWith("provider-silent"),
      "the file of the key is not there, and the image was ready": readsWith("key-missing"),
      "the key is of another account, and the image was ready": readsWith("other-account"),
      "the provider refuses the key, and the image was ready": readsWith("key-refused"),
    },
    refused: {
      "the script fails: the last 16 KiB of what it printed": refusesWith("script fails", {
        type: "construction-failed",
        output: lastOfPrinted,
        minutes: null,
      }),
      "the script does not end in 30 minutes": refusesWith("script never ends", {
        type: "construction-failed",
        output: "",
        minutes: 30,
      }),
      "an item of the contract is not met: all of them": refusesWith("docker fails", {
        type: "contract-unmet",
        items: [
          itemOf("tmp"),
          { ...itemOf("docker"), state: "failed", detail: lastOfPrinted },
          ...["workspace", "shell", "bash", "git"].map(itemOf),
        ],
      }),
      "another owner, and after a restart": async (setup) => {
        const { answer } = await refused(setup, "script fails");
        await setup.passSlot();
        const other = await (await setup.open()).obtain(s2);
        assert.deepEqual(other, answer);
        assert.equal(setup.constructions(), 1);
        return other;
      },
      "another preparation, or another image, is named": async (setup) => {
        const { images, answer } = await refused(setup, "script fails");
        const { image } = answer;
        for (const supersedes of [
          { ...image, preparation: 2 },
          { ...image, image: "another" },
        ]) {
          assert.deepEqual(await images.obtain({ ...s1, supersedes }), answer);
        }
        await setup.pass(wholeSeconds);
        assert.equal(setup.constructions(), 1);
        return await images.obtain(s1);
      },
    },
    failed: {
      "the provider creates no machine": failsFrom("no machine is created", "provider-failure"),
      "the machine does not answer": failsFrom("no machine answers", "not-operable"),
      "the machine disappears": async (setup) => {
        const images = await setup.open();
        assert.deepEqual(await images.obtain(s1), wait("constructing"));
        await setup.pass(minute);
        setup.breaks("machine disappears");
        await setup.pass(wholeSeconds);
        return await failsWith(images, "step-lost");
      },
    },
    invalid: {
      "every problem at once, before anything else": async ({ open, constructions, pass }) => {
        const images = await open();
        const answer = await images.obtain({
          ...s1,
          slot: "s9",
          files: [file(".factory-sandbox/program", ""), { ...file("link", ""), content: null }],
        });
        assert(answer.kind === "invalid");
        assert.sameDeepMembers(
          answer.problems.map(({ path, code }) => [path, code]),
          [
            [".factory-sandbox/program", "reserved-name"],
            ["link", "not-a-file"],
            ["Dockerfile", "no-dockerfile"],
          ],
        );
        await pass(minute);
        assert.equal(constructions(), 0);
        return answer;
      },
    },
    "slot-unusable": {
      "it was never granted, or is of another owner": async ({ open }) => {
        const images = await open();
        assert.equal((await images.obtain({ ...s1, owner: ownerOf("W2") })).kind, "slot-unusable");
        return await images.obtain({ ...s1, slot: "s9" });
      },
      "it ended, also with the image ready": async (setup) => {
        const { images } = await prepared(setup);
        await setup.passSlot();
        return await images.obtain(s1);
      },
    },
  },
});

/** `respond`: what each request gets. Until a test puts another, the image of any files is ready, and is the same in any order. A promise makes it late. */
export type ImagesControls = { respond: (request: Request) => Answer | Promise<Answer> };

export function imagesStandIn(): Images & ImagesControls {
  const names: string[] = [];
  return {
    respond({ files: all }) {
      const contents = all.map(({ path, content, executable }) =>
        JSON.stringify([path, content && [...content], executable]),
      );
      const name = contents.toSorted().join();
      if (!names.includes(name)) names.push(name);
      return { kind: "ready", image: { image: `image-${names.indexOf(name)}`, preparation: 1 } };
    },
    async obtain(request) {
      return await this.respond(request);
    },
  };
}
