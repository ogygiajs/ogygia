/**
 * `ogygia/one-message-link` (#2719): a message's link is built by the messages contract
 * (packages/core/src/contract/message-link.ts: `code_link`, `code_line`), and a coded failure goes
 * through `OgygiaError` / `warn`. Any text in package source that names the docs host spells a
 * link by hand, however it is split (a string, a template part, a piece joined or concatenated, a
 * URL's base, a regex): it drifts from the format, skips the code's wording, and
 * nothing checks the code has a page. A reader that matches on the link imports `MESSAGE_PAGES`.
 * The machine keeps its own copy (packages/machine/src/messages.ts): core depends on it, so it
 * cannot import core's. The island and lazy realms' copies waive the rule by name. oxlint reads a
 * .svelte file's scripts only; its markup is internal/checks/svelte-markup-links.ts's.
 */

import { ALL_SOURCE, type Context, type Node } from "./shared.ts";

const HOST = /ogygiajs\.dev/i;

/** Whether `text` names the docs host, in any case: the one test this rule and the .svelte markup
 *  check (internal/checks/svelte-markup-links.ts) both apply. */
export function names_docs_host(text: unknown): boolean {
  return typeof text === "string" && HOST.test(text);
}
const OWNERS: readonly string[] = [
  "packages/core/src/contract/message-link.ts",
  "packages/machine/src/messages.ts",
];
const MESSAGE =
  "Text naming the docs host builds a message link by hand: throw or warn through OgygiaError / warn, build a link with code_link / code_line, or match on MESSAGE_PAGES (core's contract/message-link.ts).";

export const one_message_link = {
  meta: {
    type: "problem",
    docs: {
      description: "One message link builder: core's contract/message-link.ts.",
    },
  },
  create(context: Context) {
    const file = (context.filename ?? context.getFilename?.() ?? "").replaceAll(
      "\\",
      "/",
    );
    if (!ALL_SOURCE.test(file) || OWNERS.some((owner) => file.endsWith(owner)))
      return {};
    const check = (node: Node, text: unknown) => {
      if (names_docs_host(text)) context.report({ node, message: MESSAGE });
    };
    return {
      Literal(node: Node) {
        check(
          node,
          (node as { regex?: { pattern?: string } }).regex?.pattern?.replaceAll(
            "\\",
            "",
          ) ?? node.value,
        );
      },
      TemplateElement(node: Node) {
        check(node, (node.value as { raw?: string } | undefined)?.raw);
      },
      JSXText(node: Node) {
        check(node, node.value);
      },
    };
  },
};
