// One response through the rewrite pass, for the node tests: a document chunk by chunk, or a
// region answer, with each recovered failure collected instead of said.
import type { RequestEvent } from '@sveltejs/kit';
import { rewrite_pass, step_of, type Failure } from '../../src/pass.ts';
import type { ElementRewrite, PageRewrite } from '../../src/types.ts';

export const event_of = (url = 'http://x/p'): RequestEvent => {
	const request = new Request(url);
	return { request, url: new URL(request.url) } as RequestEvent;
};
export const island = (inner: string): string =>
	`<ogygia-region entry="./a.js" data-og-fp="f1">${inner}</ogygia-region>`;
export const doc = (body: string): string =>
	`<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`;

export function response(defs: (ElementRewrite | PageRewrite)[], event = event_of()) {
	const failed: Failure[] = [];
	const pass = rewrite_pass(defs.map(step_of), event, {
		dev: false,
		failed: (f) => failed.push(f)
	});
	const chunk = (html: string, p: { csr?: boolean; done?: boolean } = {}) =>
		pass.document(html, {
			csr: p.csr ?? false,
			answer: false,
			head: html.includes('</head>'),
			body: html.includes('</body>'),
			done: p.done ?? true
		});
	return { pass, chunk, failed };
}
