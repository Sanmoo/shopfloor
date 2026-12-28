import { isUtf8 } from "node:buffer";
import { isAlias, isNode, isScalar, LineCounter, type Node, parseDocument, visit } from "yaml";
import { futureCapabilities, type Capabilities } from "../domain/capabilities.ts";
import { check, invalidYaml, type Checked } from "../domain/check.ts";
import { faultsOf } from "./configuration-schema.ts";

const syntaxErrors: Readonly<Record<string, string>> = {
  DUPLICATE_KEY: "há uma chave repetida",
  MULTIPLE_DOCS: "há mais de um documento",
};

/** What `yaml` accepts, and the Factory does not. */
function refusedForm(node: Node, isKey: boolean): string | null {
  if (isAlias(node) || node.anchor) return "há uma âncora ou um alias";
  if (node.tag) return "há uma tag";
  const value = isScalar(node) ? node.value : undefined;
  if (isKey && typeof value !== "string") return "há uma chave que não é texto";
  if (typeof value === "number" && !Number.isFinite(value)) return "há um número que não é finito";
  return null;
}

/** The own validation of a `config.yaml`: it asks nothing of another module. */
export function checkConfiguration(
  content: Uint8Array,
  capabilities: Capabilities = futureCapabilities,
): Checked {
  // The byte of a line break is never part of another character.
  const bytes = Buffer.from(content).toString("latin1").split("\n");
  const broken = bytes.findIndex((line) => !isUtf8(Buffer.from(line, "latin1")));
  if (broken >= 0) return invalidYaml("o texto não é UTF-8", broken + 1);

  const lineCounter = new LineCounter();
  const text = new TextDecoder().decode(content);
  const document = parseDocument(text, { lineCounter });
  // The message of the error stays behind: it has the text of the line, which may be a credential.
  const found = document.errors.map(({ code, pos }) => ({
    what: syntaxErrors[code] ?? "a sintaxe está errada",
    at: pos[0],
  }));
  visit(document, (place, node) => {
    if (!isNode(node)) return;
    const what = refusedForm(node, place === "key");
    if (what === null) return;
    // Every node that came from a text has a range. The one of a block begins after its anchor and its tag.
    const mark = node.anchor ? `&${node.anchor}` : node.tag ? "!" : "";
    found.push({ what, at: text.lastIndexOf(mark, node.range![0]) });
  });
  const [first] = found;
  if (first) return invalidYaml(first.what, lineCounter.linePos(first.at).line);

  const value: unknown = document.toJS();
  return check(value, faultsOf(value), capabilities);
}
