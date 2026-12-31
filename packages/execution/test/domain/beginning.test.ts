import { expect, test } from "vitest";
import { lastAtWork } from "../../src/domain/beginning.ts";
import { invocation, working } from "../invocation.ts";
import { started } from "../started.ts";

test("the last agent at work on an activity is not the one of another, nor one that never had a turn", () => {
  const invocations = [
    invocation({ id: "i1" }),
    invocation({ id: "i2" }),
    invocation({ id: "i3", position: "1" }),
    invocation({ id: "i4", turns: [] }),
  ];
  const run = { ...working(started), invocations };
  expect(lastAtWork(run, "0")?.id).toBe("i2");
  expect(lastAtWork(run, "2")).toBeUndefined();
});
