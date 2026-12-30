import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createSecureServer } from "node:http2";
import type { AddressInfo, Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getCACertificates, setDefaultCACertificates } from "node:tls";
import { runCommand } from "@factory/shared/command";
import { controlledClock } from "@factory/shared/controlled-clock";
import { getGlobalDispatcher, MockAgent, setGlobalDispatcher } from "undici";
import { expect, onTestFinished, test } from "vitest";
import { createLizard } from "../../src/adapters/lizard/provider.ts";
import { access, sample } from "../lizard.ts";

/** For this machine, and made now: no key stays in the repository. */
async function certificate() {
  const folder = await mkdtemp(join(tmpdir(), "factory-certificate-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  const subject = ["-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1"];
  const key = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"];
  const made = await runCommand({
    file: "openssl",
    args: ["req", "-x509", ...key, ...subject, "-days", "2", "-keyout", "key", "-out", "cert"],
    cwd: folder,
    env: {},
    timeoutSeconds: 10,
    maxOutputBytes: 10_000,
  });
  expect(made).toMatchObject({ kind: "exited", code: 0 });
  return {
    key: await readFile(join(folder, "key"), "utf8"),
    cert: await readFile(join(folder, "cert"), "utf8"),
  };
}

/** Accepts the two versions, and keeps the one of each request. */
async function secureServer(identity: { key: string; cert: string }) {
  const versions: string[] = [];
  const server = createSecureServer({ ...identity, allowHTTP1: true }, (request, response) => {
    versions.push(request.httpVersion);
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(sample("projects").response.body));
  });
  const sockets = new Set<Socket>();
  server.on("connection", (socket: Socket) => sockets.add(socket));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  return { versions, url: `https://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

const deps = {
  clock: controlledClock("2026-12-30T10:00:00.000Z"),
  log: () => {},
  program: async () => new Uint8Array(),
};

test("the requests to Lizard go by HTTP/1.1, and only them, until it closes", async () => {
  const identity = await certificate();
  const trusted = getCACertificates("default");
  setDefaultCACertificates([...trusted, identity.cert]);
  onTestFinished(() => setDefaultCACertificates(trusted));
  const ours = await secureServer(identity);
  const other = await secureServer(identity);

  const before = getGlobalDispatcher();
  const provider = createLizard({ ...deps, apiUrl: ours.url });
  expect(await provider.account(access)).toBe("reached");
  await (await fetch(other.url)).text();
  await provider.close();
  expect(getGlobalDispatcher()).toBe(before);
  await (await fetch(ours.url)).text();
  expect([ours.versions, other.versions]).toEqual([["1.1", "2.0"], ["2.0"]]);
});

test("the key only goes to the address of Lizard", async () => {
  const provider = createLizard(deps);
  onTestFinished(() => provider.close());
  // It answers in the place of the network, and nothing leaves this process.
  const nowhere = new MockAgent();
  nowhere.disableNetConnect();
  const { request, response } = sample("projects");
  const { method, path } = request;
  nowhere
    .get("https://lizard.build")
    .intercept({ method, path })
    .reply(200, response.body as object[]);
  setGlobalDispatcher(nowhere);
  expect(await provider.account(access)).toBe("reached");
});
