import { afterEach, describe, expect, it } from 'vitest';
import { build_module_map } from '../src/build/module-map.ts';

// The work the map does, counted by the characters its string searches scan (an indexOf from its
// start to the match or the end, a lastIndexOf back to the match or the start, a slice's length, one
// per charCodeAt), not the wall time: a big server chunk (#2718: ~970k lines, ~10k modules) took minutes when each module's
// miss rescanned the whole chunk.

const proto = String.prototype;
/** The methods as the engine has them, kept off the prototype's own lookups while counting. */
const real = {
	indexOf: Object.getOwnPropertyDescriptor(proto, 'indexOf')!.value as typeof proto.indexOf,
	lastIndexOf: Object.getOwnPropertyDescriptor(proto, 'lastIndexOf')!
		.value as typeof proto.lastIndexOf,
	slice: Object.getOwnPropertyDescriptor(proto, 'slice')!.value as typeof proto.slice,
	charCodeAt: Object.getOwnPropertyDescriptor(proto, 'charCodeAt')!.value as typeof proto.charCodeAt
};
let work = 0;
afterEach(() => Object.assign(proto, real));

function count(): void {
	work = 0;
	proto.indexOf = function (this: string, s: string, from?: number) {
		const start = Math.max(0, from ?? 0);
		const at = real.indexOf.call(this, s, from);
		work += at === -1 ? this.length - start : at - start + s.length;
		return at;
	};
	proto.lastIndexOf = function (this: string, s: string, from?: number) {
		const start = Math.min(this.length - 1, from ?? this.length);
		const at = real.lastIndexOf.call(this, s, from);
		work += at === -1 ? start + 1 : start - at + 1;
		return at;
	};
	proto.slice = function (this: string, a?: number, b?: number) {
		const out = real.slice.call(this, a, b);
		work += out.length;
		return out;
	};
	proto.charCodeAt = function (this: string, i: number) {
		work++;
		return real.charCodeAt.call(this, i);
	};
}

/** A chunk of `k` modules, each opening with an import the bundler drops: no module's opening text
 *  is in the chunk, so each is found by its first solid line. */
function bundle(k: number) {
	const modules: Record<string, { code: string }> = {};
	const parts: string[] = [];
	for (let i = 0; i < k; i++) {
		const body = Array.from(
			{ length: 6 },
			(_, j) => `export const value_${i}_${j} = compute(${i}, ${j}, 'some padding text');`
		).join('\n');
		modules[`/root/src/m${i}.ts`] = {
			code: ["import { compute } from './compute.ts';", body, ''].join('\n')
		};
		parts.push(body);
	}
	const code = `${parts.join('\n')}\n`;
	return {
		code,
		input: { 'chunks/server.js': { type: 'chunk', fileName: 'chunks/server.js', code, modules } }
	};
}

describe('build_module_map: linear in the chunk (#2718)', () => {
	it('the work per character of chunk stays flat as the chunk grows: no module rescans it', () => {
		const per_char: number[] = [];
		for (const k of [250, 1000]) {
			const { code, input } = bundle(k);
			count();
			const map = build_module_map(input, '/root');
			Object.assign(proto, real);
			expect(map.map.chunks['chunks/server.js']).toHaveLength(k);
			per_char.push(work / code.length);
		}
		// four times the modules: the same work per character (0.19.2 did four times as much)
		expect(per_char[1]! / per_char[0]!).toBeLessThan(1.5);
		expect(per_char[1]!).toBeLessThan(64);
	});
});
