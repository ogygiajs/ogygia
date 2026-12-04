// The restorer in a browser's document (happy-dom stands in: its own DOM work counts too), on the
// streamed page of bench/page.ts rewritten by a scoped render, its head (the shadow sheets) kept:
// the whole page restored at once (the first chunk's restorer), and the page as it streams, each
// chunk restoring only what came since the last restore with the short call (`lite`). Chunk by
// chunk reads each node about once, so its total stays near the whole page's: no chunk reads the
// whole document again. The replace case is the whole page with every planned host's
// `og-handoff="replace"`: one observer for all of their roots, so it grows with the hosts, not
// their square.
import type { RequestEvent } from '@sveltejs/kit';
import { Window } from 'happy-dom';
import { bench } from '@bench/heisenbench/bench';
import { restore } from '../src/restore.ts';
import { rewrite_pass, step_of } from '../src/pass.ts';
import type { RewriteElement } from '../src/types.ts';
import { fake_scoped } from '../test/fixtures/fake-scoped-render.ts';
import { streamed } from './page.ts';

const EVENT = { request: new Request('http://x/'), url: new URL('http://x/') } as RequestEvent;
const scoped = (handoff: string) => (els: readonly RewriteElement[]) =>
	els.map((el) => ({
		html: fake_scoped(el.html.replaceAll('x-card', 'demo-card'))
			.replaceAll('demo-card', 'x-card')
			.replace(/^<x-card og-h="/, `<x-card ${handoff}og-h="`),
		sheets: [{ key: 'x-card.shadow', css: 'b{color:red}', scope: 'shadow' as const }]
	}));

async function rendered(k = 1, handoff = ''): Promise<{ head: string; parts: string[] }> {
	const chunks = streamed(k);
	const pass = rewrite_pass([step_of({ match: 'x-', render: scoped(handoff) })], EVENT, {
		dev: false
	});
	let head = '';
	const parts: string[] = [];
	for (let i = 0; i < chunks.length; i++) {
		const r = await pass.document(chunks[i], {
			csr: false,
			answer: false,
			head: false,
			body: false,
			done: i === chunks.length - 1
		});
		head += r.head;
		parts.push(r.html.replace(/<script data-og-restore>[^]*?<\/script>/g, ''));
	}
	return { head, parts };
}

function browser() {
	const win = new Window({ url: 'http://x/' });
	const g = globalThis as Record<string, unknown>;
	for (const k of ['window', 'document', 'CustomEvent', 'MutationObserver', 'CSSStyleSheet', 'CSS'])
		g[k] = k === 'window' ? win : (win as unknown as Record<string, unknown>)[k];
	return win;
}

async function whole(k = 1, handoff = '') {
	const { head, parts } = await rendered(k, handoff);
	const win = browser();
	win.document.head.innerHTML = head;
	win.document.body.innerHTML = parts.join('');
	return { doc: win.document as unknown as Document };
}

async function chunked(k = 1) {
	const { head, parts } = await rendered(k);
	const win = browser();
	const doc = win.document as unknown as Document;
	doc.head.innerHTML = head;
	const frags = parts.map((p) => {
		const t = doc.createElement('template');
		t.innerHTML = p;
		return t.content;
	});
	return { doc, frags };
}

bench(
	'restore: the whole streamed page at once (the first chunk’s restorer)',
	({ doc }) => restore(doc),
	{ setup: () => whole(), scale: (_ctx, k) => whole(k) }
);

bench(
	'restore: chunk by chunk, each restoring only what came since the last restore',
	({ doc, frags }) => {
		let n = 0;
		for (const f of frags) {
			doc.body.append(f);
			n += restore(doc, 1);
		}
		return n;
	},
	{ setup: () => chunked(), scale: (_ctx, k) => chunked(k) }
);

bench(
	'restore: the whole page, every planned host og-handoff="replace" (linear in the hosts)',
	({ doc }) => restore(doc),
	{
		setup: () => whole(1, 'og-handoff="replace" '),
		scale: (_ctx, k) => whole(k, 'og-handoff="replace" ')
	}
);
