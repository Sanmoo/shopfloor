import type { SlotAnswer } from "../../resources/api/slots.ts";
import { refusalRate } from "../domain/refusals.ts";

export function measureRefusals(answers: readonly SlotAnswer[]): number {
  return refusalRate(answers.filter((answer) => answer.kind !== "granted").length, answers.length);
}
