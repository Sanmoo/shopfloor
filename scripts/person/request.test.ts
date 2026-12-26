import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "./request.ts";

const answer = (body: BodyInit) => request(async () => new Response(body), "https://a.example", {});

await test("an answer that is not JSON has a status and no body", async () => {
  assert.deepEqual(await answer("<html>"), { status: 200, body: undefined });
  assert.deepEqual(await answer('{ "a": 1 }'), { status: 200, body: { a: 1 } });
});

await test("a connection that falls in the middle of the body is a problem of the network", async () => {
  const body = new ReadableStream({
    pull(controller) {
      controller.error(new Error("secret in the headers"));
    },
  });
  await assert.rejects(answer(body), /^Error: não consegui falar com a\.example$/);
});
