import type { Answered, GitHub } from "@factory/shared/github";
import type { Log } from "@factory/shared/log";
import { z } from "zod";
import type { Sent, Tracker, Write } from "../application/ports.ts";
import type { WrittenComment } from "../domain/ticket/request.ts";
import { refusalOf } from "./refusal.ts";

const commentsShape = z.array(
  z.object({
    id: z.int().positive(),
    created_at: z.iso.datetime(),
    updated_at: z.iso.datetime(),
    body: z.string().nullish(),
    // null: the account was deleted.
    user: z.object({ login: z.string(), type: z.string() }).nullish(),
    performed_via_github_app: z.object({ id: z.int() }).nullish(),
    author_association: z.string(),
  }),
);
const longestMessage = 500;
/** The other levels come as the nearest one below: `maintain` is `write`, and `triage` is `read`. */
const accessShape = z.object({ permission: z.enum(["admin", "write", "read", "none"]) });

/** One second before it: GitHub does not say whether what was written at that very second also comes. */
const sinceOf = (from: string) =>
  Temporal.Instant.from(from).subtract({ seconds: 1 }).toString({ smallestUnit: "second" });

/** What GitHub says of a refusal, in one line. */
function messageOf({ status, body }: Answered): string {
  const { message } = Object(body) as { message?: unknown };
  const text = typeof message === "string" ? message.replace(/\s+/g, " ").trim() : "";
  return text.slice(0, longestMessage) || `HTTP ${status}`;
}

function requestOf(write: Write, path: string) {
  switch (write.kind) {
    case "comment":
      return { method: "POST", path: `${path}/comments`, body: { body: write.body } } as const;
    case "remove-label": {
      const label = encodeURIComponent(write.label);
      return { method: "DELETE", path: `${path}/labels/${label}` } as const;
    }
    case "close":
      return {
        method: "PATCH",
        path,
        body: { state: "closed", state_reason: "completed" },
      } as const;
  }
}

/** What GitHub answered to a sending. */
function sentOf(reply: Answered): Sent {
  const { status } = reply;
  if (status < 300) return { kind: "accepted" };
  // The repository has just received another name. The next reading brings it.
  if (status < 400) return { kind: "failed", notBefore: null };
  const message = messageOf(reply);
  // Only who takes a label away hears this one: it is already so.
  if (message === "Label does not exist") return { kind: "accepted" };
  return { kind: "refused", message };
}

/** Reads and writes in one issue, by its place. */
export function issueAccess({
  github,
  log,
}: {
  readonly github: GitHub;
  readonly log: Log;
}): Pick<Tracker, "readComments" | "readAccess" | "send"> {
  /** The repositories that refused the last request. The access may be newer than the token in memory. */
  const refused = new Set<string>();
  async function renewAccess(name: string) {
    if (refused.delete(name)) await github.permissions();
  }

  return {
    async readComments({ name, number, from, page = 1, purpose, signal }) {
      await renewAccess(name);
      const self = await github.self();
      if (self.kind !== "known") return refusalOf(self, log);
      const since = from === null ? "" : `&since=${encodeURIComponent(sinceOf(from))}`;
      const next = page === 1 ? "" : `&page=${page}`;
      const path = `/repos/${name}/issues/${number}/comments?per_page=100${since}${next}`;
      const reply = await github.rest({ purpose, method: "GET", path, signal });
      if (reply.kind !== "answered") return refusalOf(reply, log);
      const { status, body, next: following } = reply;
      const { data, error } = commentsShape.safeParse(body);
      if (status !== 200 || error) {
        refused.add(name);
        log({ code: "comments-not-read", ticket: `${name}#${number}`, status, error });
        return { kind: "failed", notBefore: null };
      }
      const comments = data.map(({ id, body: text, user, ...comment }): WrittenComment => ({
        id,
        createdAt: comment.created_at,
        updatedAt: comment.updated_at,
        author: user?.login ?? "ghost",
        // By the number: the App may receive another name. A person may also write through it.
        isOwn: user?.type === "Bot" && comment.performed_via_github_app?.id === self.appId,
        isPerson: user?.type === "User",
        association: comment.author_association,
        body: text ?? "",
      }));
      return { kind: "read", comments, hasMore: following !== null };
    },

    async readAccess({ name, login, purpose, signal }) {
      const path = `/repos/${name}/collaborators/${login}/permission`;
      const reply = await github.rest({ purpose, method: "GET", path, signal });
      if (reply.kind !== "answered") return refusalOf(reply, log);
      const { status, body } = reply;
      const message = messageOf(reply);
      // Any other 404 is of the repository, which the Factory may have stopped reaching: it says nothing of the person.
      if (status === 404 && message.endsWith(" is not a user"))
        return { kind: "read", mayWrite: false };
      const { data, error } = accessShape.safeParse(body);
      if (status !== 200 || error) {
        log({ code: "access-not-read", repository: name, login, status, message, error });
        return { kind: "failed", notBefore: null };
      }
      return { kind: "read", mayWrite: ["admin", "write"].includes(data.permission) };
    },

    async send({ name, number, write, confirm, signal }) {
      // In an address, these are steps to another place: one of them is the one that removes every label.
      if (write.kind === "remove-label" && /^\.{0,2}$/.test(write.label))
        return { kind: "refused", message: "não há como retirar uma label com este nome" };
      await renewAccess(name);
      const request = requestOf(write, `/repos/${name}/issues/${number}`);
      const reply = await github.rest({ purpose: "effect", confirm, signal, ...request });
      if (reply.kind === "inconclusive") {
        log({ code: "effect-uncertain", ticket: `${name}#${number}`, reason: reply.reason });
        return { kind: "uncertain" };
      }
      if (reply.kind === "not-done")
        return reply.reason === "withheld" ? { kind: "withheld" } : refusalOf(reply, log);
      const sent = sentOf(reply);
      if (sent.kind === "refused") {
        refused.add(name);
        const { status } = reply;
        log({ code: "effect-refused", ticket: `${name}#${number}`, status, message: sent.message });
      }
      return sent;
    },
  };
}
