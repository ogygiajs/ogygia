// Fragment federation on the wire: lifting a remote app's full document into the fragment shape
// (head channel, stylesheets, body and island graph pinned to the remote's origin), and the signed
// hop: signing a request, and verifying it against the keys in rotation with the replay guard
// holding a busy minute's signatures.
import { generateKeyPairSync } from 'node:crypto';
import { bench } from '@bench/heisenbench/bench';
import {
	absolutize,
	fragment_document,
	lift_document,
	widget_document,
	sign_headers,
	verify_signed_request,
	__heisenbench as wire
} from '../src/wire.ts';

const ORIGIN = 'https://cms.example.test';

/** A remote app's rendered page: head hints and meta, `regions` islands, the island graph script. */
function remote_document(regions: number): string {
	const head = [
		'<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="description" content="Catalog"><meta property="og:image" content="/img/og.png"><link rel="canonical" href="/catalog"><title>Catalog</title>'
	];
	for (let i = 0; i < 12; i++)
		head.push(`<link rel="stylesheet" href="/_app/immutable/assets/s${i}.css">`);
	head.push(
		'<style>.x{color:red}</style><script type="module" data-ogygia-runtime src="/_app/ogygia/runtime.js"></script></head>'
	);
	const graph: { h: string[]; e: Record<string, number[]>; s: Record<string, string> } = {
		h: [],
		e: {},
		s: {}
	};
	for (let c = 0; c < 30; c++) graph.h.push(`/_app/immutable/chunks/c${c}.js`);
	const body = ['<body><div style="display: contents">'];
	for (let i = 0; i < regions; i++) {
		const entry = `/_app/ogygia/og-region.${(i * 2654435761).toString(16).slice(0, 12)}.js`;
		graph.e[entry] = [i % 30, (i * 7) % 30, (i * 13) % 30];
		if (i % 10 === 0) graph.s[entry] = `/_app/immutable/og-region.${i}.X1.js`;
		body.push(
			`<ogygia-region entry="${entry}" wake="visible"><article><img src="/img/${i}.webp" alt=""><a href="/catalog/${i}">Item ${i}</a><p>${'Lorem ipsum dolor sit amet. '.repeat(8)}</p></article></ogygia-region>`
		);
	}
	body.push(
		`<script type="application/json" data-ogygia-graph>${JSON.stringify(graph)}</script></div></body>`
	);
	return `<!doctype html><html lang="en">${head.join('')}${body.join('')}</html>`;
}

function keys(): { pub: string; priv: string } {
	const { publicKey, privateKey } = generateKeyPairSync('ed25519');
	return {
		pub: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
		priv: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
	};
}

bench(
	'lift_document: a remote page into the fragment shape',
	({ html }) => lift_document(html, ORIGIN).body.length,
	{
		setup: () => ({ html: remote_document(150) }),
		scale: (_ctx, k) => ({ html: remote_document(150 * k) })
	}
);

/** A peer's page answer as it arrives: `css` stylesheets, `sources` receipt tags, a trace. */
function answer(css: number, sources: number): unknown {
	return JSON.parse(
		JSON.stringify({
			status: 200,
			title: 'Catalog',
			css: Array.from({ length: css }, (_, i) => `<link rel="stylesheet" href="/s${i}.css">`),
			body: '<p>catalog</p>',
			path: '/catalog',
			sources: Array.from({ length: sources }, (_, i) => `s:${i}:abcdef`),
			trace: { trace_id: 'a'.repeat(32), span_id: 'b'.repeat(16) },
			server_ms: 12.5
		})
	);
}

bench(
	"a peer's answer read as its document (each field its own type)",
	({ v, w }) => (fragment_document(v) !== null) === (widget_document(w) !== null),
	{
		setup: () => ({ v: answer(12, 40), w: { html: '<p>kpis</p>', sources: ['s:1:abc'] } }),
		scale: (ctx, k) => ({ ...ctx, v: answer(12 * k, 40 * k) })
	}
);

// (an answer from a peer whose render read varies: each one's value, or null for per visitor)
bench(
	"a peer's answer that names the varies its render read, read as its document",
	({ v }) => fragment_document(v) !== null,
	{
		setup: () => {
			const reads: Record<string, string | null> = {};
			for (let i = 0; i < 24; i++) reads[`flag@main:f${i}`] = i % 6 === 0 ? null : `v${i % 3}`;
			return { v: { ...(answer(12, 40) as object), reads } };
		}
	}
);

bench(
	'absolutize: a widget body with its island graph',
	({ html }) => absolutize(html, ORIGIN).length,
	{
		setup: () => {
			const doc = remote_document(60);
			return { html: doc.slice(doc.indexOf('<body>')) };
		}
	}
);

// (the rare tags: an asset name written twice, the first kept; a name past ASCII, read as the map
// reads it)
bench(
	'absolutize: tags that repeat an asset name or spell one past ASCII',
	({ html }) => absolutize(html, ORIGIN).length,
	{
		setup: () => {
			const parts: string[] = [];
			for (let i = 0; i < 20; i++) {
				parts.push(
					`<img src="/_app/a${i}.webp" SRC="/_app/b${i}.webp" alt="">`,
					`<x-widget data-Äsrc="/og/w${i}.js" href="/_app/w${i}.css"></x-widget>`
				);
			}
			return { html: parts.join('') };
		}
	}
);

bench(
	'absolutize: a fragment of responsive images, every srcset and imagesrcset candidate pinned',
	({ html }) => absolutize(html, ORIGIN).length,
	{
		setup: () => {
			const set = (i: number, ext: string) =>
				[320, 640, 1280]
					.map((w) => `/__ogygia__/i/s${i}/h${i}-${w}x${w}/a.jpg.${ext} ${w}w`)
					.join(', ');
			const parts: string[] = [
				`<link rel="preload" as="image" href="/__ogygia__/i/s/h-640x640/a.jpg.avif" imagesrcset="${set(0, 'avif')}">`
			];
			for (let i = 0; i < 20; i++)
				parts.push(
					`<picture><source type="image/avif" srcset="${set(i, 'avif')}"><img src="/__ogygia__/i/s${i}/h${i}-640x640/a.jpg.webp" srcset="${set(i, 'webp')}" alt=""></picture>`
				);
			return { html: parts.join('') };
		}
	}
);

bench(
	'absolutize: a fragment of CSS backgrounds, every image a style attribute names pinned',
	({ html }) => absolutize(html, ORIGIN).length,
	{
		setup: () => {
			const parts: string[] = [];
			for (let i = 0; i < 20; i++)
				parts.push(
					`<section style="background-image:url(/__ogygia__/i/s${i}/h${i}-1280x720/a.jpg.webp);color:red"><p style="margin:0">x</p></section>`
				);
			return { html: parts.join('') };
		}
	}
);

/** Empties the process's replay memory: a take as of the end of time lets every call go and keeps
 *  nothing. */
function empty_replay_memory(): void {
	wire.calls.take('', 0, Number.MAX_SAFE_INTEGER);
}

/** The replay memory after a busy minute: `expired` calls at the end of their window, then live
 *  ones. (A call is kept until its window closes, never longer: the next verify lets the expired
 *  ones go, as it would.) */
function fill_replay_guard(expired: number): void {
	empty_replay_memory();
	const now = Date.now();
	for (let i = 0; i < expired; i++) wire.calls.take(`old-${i}`, now + 1, now);
	for (let i = 0; i < 200; i++) wire.calls.take(`live-${i}`, now + 60_000, now);
}

bench(
	'signed hop: sign, then verify against three keys in rotation and sweep the replay guard',
	({ signer, cfg, body }) => {
		const url = new URL('https://shell.example.test/og/fragment/page?path=%2Fcatalog');
		const headers = sign_headers(signer, 'POST', url, body, { sub: 'visitor-1', plan: 'pro' });
		const request = new Request(url, { method: 'POST', headers });
		return verify_signed_request(cfg, request, url, body);
	},
	{
		setup: () => {
			const rotation = [keys(), keys(), keys()];
			fill_replay_guard(1000);
			return {
				signer: rotation[2].priv,
				cfg: { publicKeys: rotation.map((k) => k.pub), audience: 'shell.example.test' },
				body: new TextEncoder().encode(JSON.stringify({ q: 'catalog', page: 2 }))
			};
		},
		scale: (ctx, k) => {
			fill_replay_guard(1000 * k);
			return ctx;
		},
		teardown: empty_replay_memory
	}
);

bench(
	'signed hop from a peer on the legacy headers only: verify against three keys in rotation',
	({ cfg, body, headers, url }) =>
		verify_signed_request(cfg, new Request(url, { method: 'POST', headers }), url, body),
	{
		setup: () => {
			const rotation = [keys(), keys(), keys()];
			fill_replay_guard(1000);
			const url = new URL('https://shell.example.test/og/fragment/page?path=%2Fcatalog');
			const body = new TextEncoder().encode(JSON.stringify({ q: 'catalog', page: 2 }));
			const headers = sign_headers(rotation[2].priv, 'POST', url, body, { sub: 'visitor-1' });
			delete headers['x-og-cap'];
			return {
				cfg: { publicKeys: rotation.map((k) => k.pub), audience: 'shell.example.test' },
				body,
				headers,
				url
			};
		},
		teardown: empty_replay_memory
	}
);
