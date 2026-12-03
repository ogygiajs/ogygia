// Every built-in theme, light and dark (by the media query and by `data-theme`), keeps its text
// pairs at WCAG AA (4.5:1): the accent fill under its contrast text, the faint text on the page and
// the sidebar, and every token color of the default code palette on the code surface. And no rule
// dims faint text further with `opacity`, which would undo its ratio.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { dedent } from '@ogygia/core/plugin/utils';
import { highlight } from '../src/markdown/highlight.ts';

const SITE = fileURLToPath(new URL('../src/site/', import.meta.url));
const THEMES: [string, string][] = [
	['theme.css', `${SITE}theme.css`],
	...readdirSync(`${SITE}themes`).map((f): [string, string] => [f, `${SITE}themes/${f}`])
];

const HEX_RE = /^#[0-9a-f]{6}$/i;
const TOKEN_RE = /(--og-[\w-]+):\s*([^;]+);/g;
const MODES: [string, 'light' | 'dark', RegExp][] = [
	['light', 'light', /(?:^|\n)\t:root \{([^}]*)\}/],
	['dark (media)', 'dark', /@media \(prefers-color-scheme: dark\) \{\s*:root \{([^}]*)\}/],
	['light (data-theme)', 'light', /:root\[data-theme='light'\] \{([^}]*)\}/],
	['dark (data-theme)', 'dark', /:root\[data-theme='dark'\] \{([^}]*)\}/]
];

function luminance(hex: string): number {
	const [r, g, b] = [1, 3, 5].map((i) => {
		const c = parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
	const [x, y] = [luminance(a), luminance(b)];
	return Math.round(((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)) * 100) / 100;
}

type Mode = { theme: string; mode: string; scheme: 'light' | 'dark'; tokens: Map<string, string> };

const modes: Mode[] = THEMES.flatMap(([theme, file]) => {
	const css = readFileSync(file, 'utf8');
	return MODES.map(([mode, scheme, re]) => {
		const block = re.exec(css);
		if (!block) throw new Error(`${theme} has no ${mode} tokens`);
		const tokens = new Map([...block[1].matchAll(TOKEN_RE)].map((m) => [m[1], m[2].trim()]));
		return { theme, mode, scheme, tokens };
	});
});

function hex(m: Mode, token: string): string {
	const v = m.tokens.get(token);
	if (!v || !HEX_RE.test(v)) throw new Error(`${m.theme} ${m.mode}: ${token} is ${v}, not a hex`);
	return v;
}

/** Each pair under 4.5:1, as `theme mode: what ratio`. */
function failing(pairs: (m: Mode) => [string, string, string][]): string[] {
	return modes.flatMap((m) =>
		pairs(m)
			.map(([what, fg, bg]) => [what, contrast(fg, bg)] as const)
			.filter(([, ratio]) => ratio < 4.5)
			.map(([what, ratio]) => `${m.theme} ${m.mode}: ${what} ${ratio}`)
	);
}

describe('built-in themes keep their text pairs at AA (#2327)', () => {
	it('the accent fill under its contrast text reaches 4.5:1', () => {
		expect(
			failing((m) => [
				['accent-contrast on accent', hex(m, '--og-accent-contrast'), hex(m, '--og-accent')]
			])
		).toEqual([]);
	});

	it('faint text on the page and on the sidebar reaches 4.5:1', () => {
		expect(
			failing((m) => [
				['text-faint on bg', hex(m, '--og-text-faint'), hex(m, '--og-bg')],
				['text-faint on bg-subtle', hex(m, '--og-text-faint'), hex(m, '--og-bg-subtle')]
			])
		).toEqual([]);
	});

	it('no rule painting faint text dims it again with opacity', () => {
		const dimmed = THEMES.flatMap(([theme, file]) =>
			[...readFileSync(file, 'utf8').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
				.filter(
					([, , body]) =>
						body.includes('color: var(--og-text-faint)') && /(^|\s)opacity:\s*0?\.\d/.test(body)
				)
				.map(([, selector]) => `${theme}: ${selector.trim()}`)
		);
		expect(dimmed).toEqual([]);
	});
});

describe('the default code themes on the built-in code surfaces (#2328)', () => {
	it('every token color reaches 4.5:1 on each theme’s code background', async () => {
		const sample = dedent`
			// a comment
			import { a } from "b";
			export const n: number = 1 + 2;
			function f<T>(x: T): T { return x; }
			class C extends D { #p = true; get v() { return this.#p; } }
			const re = /a+b/g; const t = \`x\${n}y\`; let u = undefined ?? null;
		`;
		const markup = dedent`
			<!-- note -->
			<div class="a" hidden>{x}</div>
			<style>p { color: red; }</style>
		`;
		const html = (await highlight(sample, 'ts', {})) + (await highlight(markup, 'svelte', {}));
		const types = new Set([...html.matchAll(/class="tok ([\w]+)"/g)].map(([, type]) => type));
		const css = readFileSync(`${SITE}theme.css`, 'utf8');
		const palette = new Map(
			[...css.matchAll(/--twp-(\w+): light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\);/gi)].map(
				([, role, light, dark]) => [role, { light: light.toLowerCase(), dark: dark.toLowerCase() }]
			)
		);
		const role_of = new Map(
			[
				...css.matchAll(
					/\.twinkleplop\s*(?::is\(([^)]*)\)|\.(\w+))\s*\{\s*color: var\(--twp-(\w+)\);/g
				)
			].flatMap(([, list, one, role]) =>
				(list ?? one).split(',').map((t) => [t.trim().replace(/^\./, ''), role] as const)
			)
		);
		expect([...types].filter((type) => role_of.has(type)).length).toBeGreaterThan(5);
		const pairs = [...types, 'fg'].map((type) => {
			const pair = palette.get(role_of.get(type) ?? 'fg');
			if (!pair) throw new Error(`theme.css has no color for ${type}`);
			return pair;
		});
		expect(pairs.length).toBeGreaterThan(5);
		const colors = {
			light: [...new Set(pairs.map((p) => p.light))],
			dark: [...new Set(pairs.map((p) => p.dark))]
		};
		expect(
			failing((m) => {
				const surface = m.tokens.has('--og-code-bg') ? '--og-code-bg' : '--og-bg-subtle';
				return colors[m.scheme].map((c): [string, string, string] => [
					`${c} on ${surface}`,
					c,
					hex(m, surface)
				]);
			})
		).toEqual([]);
	});
});
