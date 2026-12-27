/**
 * `differential` (§24.3): the edge and origin compute the same thing from the same request, over
 * seeded generated requests: each vary's edge value (the walk's `valueOf` over the owner's edge
 * sources) equals the owner's `recompute`; a key the edge makes parses back to its walk and is the
 * key origin's proof accepts; and the edge's `og-vid` line is core's.
 *
 * @packageDocumentation
 */
import { VID_COOKIE, vidLine } from '@ogygia/core/edge-cookie';
import type { VaryOwner } from '@ogygia/core/plugin';
import { clock } from '@ogygia/machine';
import { describe, expect, it } from 'vitest';
import { boundKey, edgeKey, parseKey } from '../edge/key.ts';
import { walk, type EdgeNodeSource, type EntryReader, type Interpreter } from '../edge/walk.ts';
import { member_hash } from '../edge/wire.ts';
import { prove_key } from '../origin-edge.ts';

export interface DifferentialOptions {
	readonly owners: readonly VaryOwner[];
	readonly programs: Readonly<Record<string, Interpreter>>;
	readonly entries?: Readonly<Record<string, EntryReader>>;
	/** The varies to compare, each in full (the owner's prefix, then its name). */
	readonly varies?: readonly string[];
	readonly seed: number;
	readonly n: number;
}

function seeded_mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-;=,"% é';

function text(r: () => number, max: number): string {
	let s = '';
	for (let i = Math.floor(r() * max); i > 0; i--) s += ALPHABET[Math.floor(r() * ALPHABET.length)];
	return s;
}

const VID_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-';
const vid = (r: () => number): string => {
	let s = '';
	for (let i = 0; i < 22; i++) s += VID_CHARS[Math.floor(r() * VID_CHARS.length)];
	return s;
};

function inputs_read_by(sources: readonly EdgeNodeSource[]): {
	cookies: string[];
	headers: string[];
} {
	const cookies: string[] = [];
	const headers: string[] = [];
	for (const s of sources) {
		if ('pure' in s) cookies.push(s.key.cookie);
		else if ('cookie' in s) cookies.push(s.cookie);
		else headers.push(s.header);
	}
	return { cookies, headers };
}

/** Registers the differential tests. */
export function differential(o: DifferentialOptions): void {
	if (!o.varies?.length)
		throw new TypeError(
			'differential: pass `varies`, the full names of the varies to compare (a vary owner does not list its own)'
		);
	const varies = o.varies.map((name) => {
		const owner = o.owners.find((w) => name.startsWith(w.prefix));
		if (!owner) throw new TypeError(`differential: no owner's prefix covers ${name}`);
		return { name, owner };
	});
	describe('edge and origin differential', () => {
		it("every vary's edge value equals its owner's recompute", async () => {
			const r = seeded_mulberry32(o.seed);
			const now = clock.wall();
			for (const { name, owner } of varies) {
				const sources = (owner.carrier?.(name)?.edge ?? []) as readonly EdgeNodeSource[];
				if (sources.length === 0) continue;
				const { cookies, headers } = inputs_read_by(sources);
				for (let i = 0; i < o.n; i++) {
					const jar = cookies
						.filter(() => r() < 0.8)
						.map((c) => `${c}=${c === VID_COOKIE ? vid(r) : encodeURIComponent(text(r, 12))}`);
					const h = new Headers();
					if (jar.length) h.set('cookie', jar.join('; '));
					for (const x of headers)
						if (r() < 0.8) h.set(x, text(r, 12).replace(/[^\x20-\x7e]/g, ''));
					const request = new Request('https://example.com/p', { headers: h });
					const parsed = new Map(
						jar.map((c) => [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)])
					);
					const node = { name, sources, hash: member_hash(name, sources), bypass: [] };
					const w = await walk(
						{
							host: 'example.com',
							path: '/p',
							resource: '/p',
							cookie: (c) => parsed.get(c),
							header: (x) => h.get(x) ?? undefined
						},
						{
							now,
							random: () => 'never-minted-here',
							nodes: { get: async (k) => (k.includes('&') ? 'leaf' : node) }
						},
						{ programs: o.programs, ...(o.entries ? { entries: o.entries } : {}), maxWalk: 2 }
					);
					const edge = w.walk[0]?.[1];
					const origin = await owner.recompute?.(request, name);
					expect(edge, `${name} for ${h.get('cookie') ?? ''}`).toBe(origin);
				}
			}
		});

		it("a key the edge makes parses back to its walk, and origin's proof accepts it", async () => {
			const r = seeded_mulberry32(o.seed ^ 0x9e3779b9);
			for (let i = 0; i < o.n; i++) {
				const resource = `/${encodeURIComponent(text(r, 30))}`;
				const walk_: [string, string][] = [];
				const hashes: string[] = [];
				for (let d = Math.floor(r() * 4); d > 0; d--) {
					walk_.push([text(r, 8) || 'v', text(r, 40)]);
					hashes.push(Math.floor(r() * 1e9).toString(36));
				}
				const full = edgeKey('l', resource, walk_, hashes);
				const key = await boundKey(full);
				const k = parseKey(key);
				if (k === null || k === 'bypass') throw new Error(`the key ${key} does not parse`);
				if (!('hashed' in k)) {
					expect(k.resource).toBe(resource);
					expect(k.walk).toEqual(walk_);
					expect(k.hashes).toEqual(hashes);
				}
				expect((await prove_key(key, { resource, walk: walk_, hashes })).ok).toBe(true);
			}
		});

		it("the edge's og-vid line is core's persist line, byte for byte", () => {
			const r = seeded_mulberry32(o.seed ^ 0x5bd1e995);
			for (let i = 0; i < Math.min(o.n, 1000); i++) {
				const id = vid(r);
				const days = 1 + Math.floor(r() * 400);
				expect(vidLine(id, days)).toBe(
					`${VID_COOKIE}=${id}; Path=/; Max-Age=${days * 86_400}; HttpOnly; SameSite=Lax; Secure`
				);
			}
		});
	});
}
