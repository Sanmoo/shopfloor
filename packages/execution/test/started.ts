import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { firstLevel } from "../src/domain/orders.ts";
import { firstProgress, newRun, type Run } from "../src/domain/run.ts";
import { requestOf } from "./request.ts";

const startedAt = "2026-12-30T10:00:00.000Z";
/** `r1`, as `implement` records it. */
export const started: Run = newRun(
  requestOf("r1", "u1"),
  { level: firstLevel, reserve: undefined, startedAt },
  firstProgress(sampleDefinition().processes["standard"]!, startedAt),
);
