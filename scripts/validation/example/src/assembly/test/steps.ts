import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { createProgram } from "../program.ts";

let program: ReturnType<typeof createProgram>;
let state: string;

Given("uma Factory com {int} Vaga", (slots: number) => {
  program = createProgram(slots);
});

When("o time cria o Ticket {string} com a label {string}", async (id: string, label: string) => {
  state = await program.steering.admit({ id, labels: [label] });
});

Then("o Trabalho dele está em {string}", (expected: string) => {
  assert.equal(state, expected);
});
