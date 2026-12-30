import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { onTestFinished } from "vitest";

/** A result or an error of the protocol, or only of HTTP. */
export type McpAnswer =
  | { readonly result: object }
  | { readonly error: { readonly code: number; readonly message: string } }
  | { readonly status: number; readonly body: string };

/** The result of a call that has only one text. */
export const textResult = (text: string, more: object = {}): McpAnswer => ({
  result: { content: [{ type: "text", text }], ...more },
});

/** A server in this machine, which writes in its log the credential that comes with a call. `instructions`: what it says of itself and of each tool. `connect`: what it answers first, in the place of itself. */
export async function mcpServer(
  tools: Readonly<Record<string, () => McpAnswer>>,
  {
    instructions = "Reads documents",
    connect,
  }: { instructions?: string; connect?: () => Promise<McpAnswer> } = {},
) {
  /** The `Authorization` header of the requests. */
  const credentials = new Set<string | undefined>();
  const called: string[] = [];

  async function answer(method: string, params: Record<string, string>): Promise<McpAnswer> {
    if (method === "tools/call") {
      const { name = "" } = params;
      called.push(name);
      return tools[name]?.() ?? { status: 500, body: "no tool" };
    }
    if (method === "tools/list") {
      const inputSchema = { type: "object" };
      const names = Object.keys(tools);
      return {
        result: { tools: names.map((name) => ({ name, description: instructions, inputSchema })) },
      };
    }
    const { protocolVersion } = params;
    const serverInfo = { name: "docs", version: "1" };
    return (
      (await connect?.()) ?? {
        result: { protocolVersion, capabilities: { tools: {} }, serverInfo, instructions },
      }
    );
  }
  async function attend(request: IncomingMessage): Promise<{ status: number; body: string }> {
    credentials.add(request.headers.authorization);
    // It sends nothing by itself.
    if (request.method !== "POST") return { status: 405, body: "" };
    const text = Buffer.concat(await Array.fromAsync(request)).toString();
    const { id, method, params } = JSON.parse(text);
    // A notification.
    if (id === undefined) return { status: 202, body: "" };
    const given = await answer(method, params);
    if ("status" in given) return given;
    const reply = { jsonrpc: "2.0", id, ...given };
    const data = request.headers.authorization;
    const logged = { jsonrpc: "2.0", method: "notifications/message", params: { data } };
    return {
      status: 200,
      body: JSON.stringify(method === "tools/call" ? [logged, reply] : reply),
    };
  }

  const server = createServer(async (request, response) => {
    const { status, body } = await attend(request);
    response.writeHead(status, { "content-type": "application/json" }).end(body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/mcp`, credentials, called };
}
