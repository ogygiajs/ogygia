import { describe, expect, test } from 'vitest';
import { dedent } from '@ogygia/core/contract';
import { uses_svelte_head } from '../src/link/svelte-head-use.ts';

describe("a module uses Svelte's head by its binding, never by its text", () => {
	test('a namespace call is a use', () => {
		expect(
			uses_svelte_head(
				"import * as $ from 'svelte/internal/client';\n$.head('1lj1c2h', ($$anchor) => {});"
			)
		).toBe(true);
	});

	test('a renamed named import is a use', () => {
		expect(
			uses_svelte_head(
				"import { head as h, template } from 'svelte/internal/client';\nh('x', () => {});"
			)
		).toBe(true);
	});

	test("a library's minified, pre-bundled call is a use, through its binding", () => {
		expect(
			uses_svelte_head(
				'import*as e from"svelte/internal/client";function t(n){e.head("k",r=>{n(r)})}export{t as default};'
			)
		).toBe(true);
	});

	test('a namespace handed on whole, or read by a computed key, is a use (the check fails closed)', () => {
		const ns = "import * as $ from 'svelte/internal/client';\n";
		expect(uses_svelte_head(`${ns}run($);`)).toBe(true);
		expect(uses_svelte_head(`${ns}const k = 'he' + 'ad'; $[k]('x', () => {});`)).toBe(true);
		expect(uses_svelte_head(`${ns}$['head']('x', () => {});`)).toBe(true);
	});

	test("a minified library's parameter, key or property named like the namespace is not a use", () => {
		const ns = 'import*as e from"svelte/internal/client";';
		expect(uses_svelte_head(`${ns}function t(e){return e.x}e.template("<p></p>");`)).toBe(false);
		expect(uses_svelte_head(`${ns}function o(e,t){return e+t}e.template("<p></p>");`)).toBe(false);
		expect(uses_svelte_head(`${ns}const n=(e)=>e;const r={e:1};r.e;e.template("<p></p>");`)).toBe(
			false
		);
		expect(uses_svelte_head(`${ns}try{}catch(e){e.head}for(const e of[]){e.head}`)).toBe(false);
	});

	test('a name that shadows the namespace in one function does not hide a use outside it', () => {
		expect(
			uses_svelte_head(
				'import*as e from"svelte/internal/client";function t(e){return e.x}e.head("k",()=>{});'
			)
		).toBe(true);
	});

	test('a named import of head that a parameter shadows is not a use', () => {
		expect(
			uses_svelte_head(
				"import { head as h } from 'svelte/internal/client';\nfunction f(h) { return h(); }"
			)
		).toBe(false);
	});

	test("a deep import of head from Svelte's own source file is a use", () => {
		expect(
			uses_svelte_head(
				"import { head } from 'svelte/src/internal/client/dom/blocks/svelte-head.js';\nhead('x', () => {});"
			)
		).toBe(true);
	});

	test("a dynamic import of Svelte's client runtime is a use (what it reads off it is not followed)", () => {
		expect(
			uses_svelte_head(
				"import('svelte/internal/client').then((m) => m.head('x', () => {}));"
			)
		).toBe(true);
	});

	test('a re-export of head is a use', () => {
		expect(uses_svelte_head("export { head as h } from 'svelte/internal/client';")).toBe(true);
	});

	test('the text "$.head(" in a string is not a use', () => {
		expect(
			uses_svelte_head(
				dedent`
					import * as $ from 'svelte/internal/client';
					const sample = "$.head('x', () => {})";
					$.template('<p></p>');
				`
			)
		).toBe(false);
		expect(uses_svelte_head('const sample = "$.head(\'x\', () => {})";')).toBe(false);
	});

	test("a module that imports Svelte's client runtime but not head is not a use", () => {
		expect(
			uses_svelte_head(
				dedent`
					import * as $ from 'svelte/internal/client';
					import { template } from 'svelte/internal/client';
					$.template('<p></p>');
					template('<i></i>');
				`
			)
		).toBe(false);
	});

	test('a head from somewhere else is not a use', () => {
		expect(uses_svelte_head("import { head } from './internal/client-helpers.js';\nhead();")).toBe(
			false
		);
	});

	test("code that does not parse but imports Svelte's client runtime is a use (fails closed)", () => {
		expect(uses_svelte_head("import * as $ from 'svelte/internal/client';\n$.head(")).toBe(true);
	});
});
