import type { Images } from "@factory/resources/api/images";
import type { Sandboxes } from "@factory/resources/api/sandboxes";
import type { DeclarationProblem, Reason, Refusal } from "@factory/resources/api/types";
import type { ChangeAroundActivity } from "../api/change-around-activity.ts";
import type { Fact, StopDetails } from "../api/types.ts";
import { vanished } from "../domain/cessation.ts";
import { delayOf, delays } from "../domain/delays.ts";
import type { ImagePreparation } from "../domain/environment.ts";
import {
  chooseImage,
  failForGood,
  failWithoutSandbox,
  forgetSandbox,
  receiveSandbox,
  refuseImage,
} from "../domain/preparation.ts";
import { leaveEnvironment } from "../domain/saving.ts";
import { stopForPreparation } from "../domain/stops.ts";
import { type Change, isOver, type Over, type Pass } from "./pass.ts";

export type SandboxNeighbors = {
  readonly changeAroundActivity: { readonly engineering: ChangeAroundActivity };
  readonly images: Images;
  readonly sandboxes: Sandboxes;
  /** What the team does not read, because the reason of the stop is shorter. */
  readonly log: (entry: { code: string } & Record<string, unknown>) => void;
};

const imageFailed: Fact = {
  code: "image-failed",
  text: "A imagem do ambiente não pôde ser preparada.",
};
const imageRefused: Fact = { code: "image-refused", text: "A imagem do ambiente foi recusada." };
const notCreated: Fact = {
  code: "sandbox-not-created",
  text: "O ambiente não pôde ser criado.",
};
const invalidDeclaration = (problems: readonly DeclarationProblem[]): Fact => ({
  code: "declaration-invalid",
  text: `a Declaração de ambiente é inválida: ${problems.map(({ text }) => text).join(" ")}`,
});

function detailsOf(refusal: Refusal): StopDetails {
  if (refusal.type === "construction-failed") {
    const { output, minutes } = refusal;
    return { kind: "build", output, minutes };
  }
  return {
    kind: "contract",
    items: refusal.items.flatMap(({ id, state, found, required }) =>
      state === "met" ? [] : [{ id, state, found, required }],
    ),
  };
}

/** Takes the open attempt to a sandbox that is ready. Each request goes with the identity that was recorded before it. */
export function createSandboxRequests({
  changeAroundActivity,
  images,
  sandboxes,
  log,
}: SandboxNeighbors): (pass: Pass) => Promise<{ readonly resource: string } | Over> {
  /** Ends this request for a sandbox. The next one has another identity, and reads the Declaration again. */
  const giveUp = (pass: Pass, change: Change): Over => pass.settle(change) ?? { again: undefined };

  const block = (pass: Pass, fact: Fact, details: StopDetails | null = null) =>
    giveUp(pass, (run, moment) =>
      stopForPreparation(forgetSandbox(run), pass.position, fact, details, moment),
    );

  function fail(pass: Pass, fact: Fact, reason: Reason): Over {
    log({ code: fact.code, run: pass.id, position: pass.position, reason });
    return giveUp(pass, (run, moment) => failWithoutSandbox(run, pass.position, fact, moment));
  }

  /** The allocation ends, and the next look asks for another one. */
  function dismiss(pass: Pass): Over {
    pass.settle((run, { now }) => leaveEnvironment(run, now));
    return pass.wait(delays.allocation, 1);
  }

  async function obtainImage(pass: Pass): Promise<ImagePreparation | Over> {
    const { request, allocation } = pass.run();
    const { attempt, declarations, refusedImage } = pass.occurrence();
    const { id: run, position } = pass;
    const { unit } = request;
    const declaration = await pass.ask(() =>
      changeAroundActivity.engineering.effectiveDeclaration({
        unit,
        run,
        position,
        attempt,
        request: declarations,
      }),
    );
    if (declaration.kind === "blocked") return block(pass, declaration.fact);
    if (declaration.kind === "inconclusive") return pass.wait(delays.code);
    const answer = await pass.ask(() =>
      images.obtain({
        owner: { type: "work", unit },
        slot: allocation as string,
        files: declaration.files,
        supersedes: refusedImage,
      }),
    );
    switch (answer.kind) {
      case "ready":
        return pass.begin((current) => chooseImage(current, answer.image)) ?? answer.image;
      case "wait":
        return pass.wait(delayOf("image-preparing", answer.reason));
      case "refused":
        return giveUp(pass, (current, moment) =>
          stopForPreparation(
            refuseImage(current, position, answer.image),
            position,
            imageRefused,
            detailsOf(answer.refusal),
            moment,
          ),
        );
      case "invalid":
        return block(pass, invalidDeclaration(answer.problems));
      case "failed":
        return fail(pass, imageFailed, answer.reason);
      case "slot-unusable":
        return dismiss(pass);
    }
  }

  function waitFor(pass: Pass, reason: Reason): Over {
    // It is asked for in this machine, and Resources says when it is ready.
    if (reason.code === "creating") return pass.wait(delays.creating, 5);
    if (reason.code === "previous-not-ceased") return pass.wait(delays.previous);
    return pass.wait(delayOf("sandbox-refused", reason));
  }

  return async (pass) => {
    const { request, allocation, sandbox } = pass.run();
    if (sandbox!.resource !== null) return { resource: sandbox!.resource };
    // Once a sandbox was asked for with an image, the same request never goes with another one.
    const image = sandbox!.image ?? (await obtainImage(pass));
    if (isOver(image)) return image;
    const answer = await pass.ask(() =>
      sandboxes.request({
        id: sandbox!.request,
        owner: { type: "work", unit: request.unit },
        slot: allocation as string,
        image,
      }),
    );
    switch (answer.kind) {
      case "ready": {
        const { resource } = answer;
        return pass.settle((run) => receiveSandbox(run, pass.position, resource)) ?? { resource };
      }
      case "wait":
        return waitFor(pass, answer.reason);
      case "image-changed":
        pass.settle(forgetSandbox);
        return pass.wait(delays.creating, 5);
      case "failed":
        return fail(pass, answer.reason.code === "vanished" ? vanished : notCreated, answer.reason);
      case "rejected":
        log({ code: notCreated.code, run: pass.id, reason: answer.reason });
        return giveUp(pass, (run, moment) =>
          failForGood(forgetSandbox(run), pass.position, notCreated, moment),
        );
      case "slot-unusable":
        return dismiss(pass);
      case "conflict":
        throw new Error(`the sandbox request ${sandbox!.request} is of something else`);
    }
  };
}
