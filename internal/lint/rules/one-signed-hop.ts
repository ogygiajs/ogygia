import type { Context, Node } from './shared.ts';

/** Federation's source, where a request to a peer is sent. */
const FEDERATION_SOURCE = /(^|\/)packages\/federation\/src\//;
/** The one file that sends a signed request, the one that makes the signature, and the package's
 *  public re-export of it. */
const SIGNER = /(^|\/)packages\/federation\/src\/(hop|wire|index)\.ts$/;
/** The file that names the signed headers, to write and to read them. */
const WIRE = /(^|\/)packages\/federation\/src\/wire\.ts$/;
/** The files that may write a signed header by its constant: the signer and the one send path. */
const HEADER_WRITERS = /(^|\/)packages\/federation\/src\/(hop|wire)\.ts$/;
/** The headers a signed request carries. */
const SIGNED_HEADER = /^x-og-(sig|cap|ts|n|user)$/i;
/** A constant that names a header (`USER_HEADER_NAME`, `SIG_HEADER`). */
const HEADER_CONSTANT = /^[A-Z][A-Z0-9_]*_HEADER(_NAME)?$/;
/** The calls that write a header onto a request: `headers.set(name, …)`, `headers.append(name, …)`. */
const HEADER_WRITES: ReadonlySet<string> = new Set(['set', 'append']);
const MESSAGE_ONE_SIGNED_HOP =
	"A signed request to a peer leaves only through peer_fetch (packages/federation/src/hop.ts): it sends with redirect: 'manual' and fails the hop on any redirect, so the signature and the visitor's claims reach only the peer (#2367). Call peer_fetch instead of signing here.";

export const one_signed_hop = {
	meta: {
		type: 'problem',
		docs: {
			description:
				'Federation signs a request to a peer only in peer_fetch, which follows no redirect.'
		}
	},
	create(context: Context) {
		const file = (context.filename ?? context.getFilename?.() ?? '').replaceAll('\\', '/');
		if (!FEDERATION_SOURCE.test(file)) return {};
		const signer = SIGNER.test(file);
		const wire = WIRE.test(file);
		const writer = HEADER_WRITERS.test(file);
		const report = (node: Node) => context.report({ node, message: MESSAGE_ONE_SIGNED_HOP });
		const header = (node: Node, text: string) => {
			if (!wire && SIGNED_HEADER.test(text)) report(node);
		};
		const constant = (node: Node | undefined) =>
			!writer &&
			node?.type === 'Identifier' &&
			HEADER_CONSTANT.test((node as { name?: string }).name ?? '');
		return {
			Identifier(node: Node) {
				if (!signer && (node as { name?: string }).name === 'sign_headers') report(node);
			},
			Literal(node: Node) {
				const value = (node as { value?: unknown }).value;
				if (typeof value !== 'string') return;
				if (!signer && value === 'sign_headers') report(node);
				header(node, value);
			},
			Property(node: Node) {
				if (node.computed && constant(node.key as Node)) report(node.key as Node);
			},
			CallExpression(node: Node) {
				const callee = node.callee as Node;
				if (callee.type !== 'MemberExpression') return;
				const name = (callee.property as { name?: string }).name;
				const first = (node.arguments as Node[])[0];
				if (name !== undefined && HEADER_WRITES.has(name) && constant(first)) report(first!);
			},
			TemplateElement(node: Node) {
				header(node, (node as { value: { cooked?: string; raw: string } }).value.raw);
			}
		};
	}
};
