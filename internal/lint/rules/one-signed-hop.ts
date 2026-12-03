import type { Context, Node } from './shared.ts';

/** Federation's source, where a request to a peer is sent. */
const FEDERATION_SOURCE = /(^|\/)packages\/federation\/src\//;
/** The one file that sends a signed request, the one that makes the signature, and the package's
 *  public re-export of it. */
const SIGNER = /(^|\/)packages\/federation\/src\/(hop|wire|index)\.ts$/;
/** The file that names the signed headers, to write and to read them. */
const WIRE = /(^|\/)packages\/federation\/src\/wire\.ts$/;
/** The headers a signed request carries. */
const SIGNED_HEADER = /^x-og-(sig|cap|ts|n|user)$/i;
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
		const header = (node: Node, text: string) => {
			if (!wire && SIGNED_HEADER.test(text))
				context.report({ node, message: MESSAGE_ONE_SIGNED_HOP });
		};
		return {
			Identifier(node: Node) {
				if (!signer && (node as { name?: string }).name === 'sign_headers')
					context.report({ node, message: MESSAGE_ONE_SIGNED_HOP });
			},
			Literal(node: Node) {
				const value = (node as { value?: unknown }).value;
				if (typeof value === 'string') header(node, value);
			},
			TemplateElement(node: Node) {
				header(node, (node as { value: { cooked?: string; raw: string } }).value.raw);
			}
		};
	}
};
