import { emptyStore } from "@factory/resources/test/doubles/slot-store";
import { createProgram } from "../src/program.ts";

export const program = createProgram(emptyStore.length);
