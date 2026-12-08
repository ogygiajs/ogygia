/**
 * `ogygia/one-message-link` (#2719): a message's link is built by the messages contract
 * (packages/core/src/contract/message-link.ts: `code_link`, `code_line`), and a coded failure goes
 * through `OgygiaError` / `warn`. A string or template holding `ogygiajs.dev/e/` anywhere else in
 * package source spells the link by hand: it drifts from the format, skips the code's wording, and
 * nothing checks the code has a page. A reader that matches on the link imports `MESSAGE_PAGES`.
 * `@ogygia/machine` keeps its own builder (packages/machine/src/messages.ts): core depends on it, so
 * it cannot import core's.
 */

import { in_source, type Context, type Node } from './shared.ts';

const PAGES = 'ogygiajs.dev/e/';
const OWNERS: readonly string[] = [
	'packages/core/src/contract/message-link.ts',
	'packages/machine/src/messages.ts'
];
const MESSAGE =
	"A message link spelled by hand: throw or warn through OgygiaError / warn, build a link with code_link / code_line, or match on MESSAGE_PAGES (core's contract/message-link.ts).";

export const one_message_link = {
	meta: {
		type: 'problem',
		docs: { description: "One message link builder: core's contract/message-link.ts." }
	},
	create(context: Context) {
		const file = (context.filename ?? context.getFilename?.() ?? '').replaceAll('\\', '/');
		if (!in_source(context) || OWNERS.some((owner) => file.endsWith(owner))) return {};
		const check = (node: Node, text: unknown) => {
			if (typeof text === 'string' && text.includes(PAGES))
				context.report({ node, message: MESSAGE });
		};
		return {
			Literal(node: Node) {
				check(node, node.value);
			},
			TemplateElement(node: Node) {
				check(node, (node.value as { raw?: string } | undefined)?.raw);
			}
		};
	}
};
