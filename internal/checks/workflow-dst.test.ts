import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

const ROOT = path.resolve(import.meta.dirname, '../..');
const doc = parse(readFileSync(path.join(ROOT, '.github/workflows/dst.yml'), 'utf8')) as {
	on: { schedule: { cron: string }[] };
	concurrency: { group: string; 'cancel-in-progress': boolean };
	jobs: Record<string, { if: string }>;
};

type Scope = Record<string, unknown>;

const TOKEN = /\s*(?:'([^']*)'|(==|!=|&&|\|\||[()])|([A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)*))/y;

/**
 * What a condition (or the inside of a `${{ }}`) says for one trigger. Only the operators dst.yml
 * uses (`==`, `!=`, `&&`, `||`, parentheses, string literals) and the `github` and `inputs`
 * contexts are read; anything else throws.
 */
function evaluate(expression: string, github: object, inputs: object): unknown {
	const scope: Scope = { github, inputs };
	const tokens: { kind: 'string' | 'op' | 'path'; text: string }[] = [];
	let at = 0;
	while (expression.slice(at).trim() !== '') {
		TOKEN.lastIndex = at;
		const m = TOKEN.exec(expression);
		assert.ok(m, `an expression this test cannot read: ${expression}`);
		if (m[1] !== undefined) tokens.push({ kind: 'string', text: m[1] });
		else if (m[2] !== undefined) tokens.push({ kind: 'op', text: m[2] });
		else tokens.push({ kind: 'path', text: m[3]! });
		at = TOKEN.lastIndex;
	}

	let next = 0;
	const accepts = (op: string) => {
		const t = tokens[next];
		if (t?.kind !== 'op' || t.text !== op) return false;
		next++;
		return true;
	};

	const primary = (): unknown => {
		const t = tokens[next++];
		assert.ok(t, `an expression that ends too soon: ${expression}`);
		if (t.kind === 'string') return t.text;
		if (t.kind === 'path') {
			let value: unknown = scope;
			for (const key of t.text.split('.')) {
				value = (value as Scope | undefined)?.[key];
			}
			return value;
		}
		assert.equal(t.text, '(', `an expression this test cannot read: ${expression}`);
		const inner = or();
		assert.ok(accepts(')'), `an expression with an unclosed parenthesis: ${expression}`);
		return inner;
	};
	const equality = (): unknown => {
		let left = primary();
		for (;;) {
			if (accepts('==')) left = left === primary();
			else if (accepts('!=')) left = left !== primary();
			else return left;
		}
	};
	const and = (): unknown => {
		let left = equality();
		while (accepts('&&')) {
			const right = equality();
			left = left ? right : left;
		}
		return left;
	};
	const or = (): unknown => {
		let left = and();
		while (accepts('||')) {
			const right = and();
			left = left ? left : right;
		}
		return left;
	};

	const value = or();
	assert.equal(next, tokens.length, `an expression this test cannot read: ${expression}`);
	return value;
}

/** A string with its `${{ }}` parts filled in. */
function interpolate(text: string, github: object, inputs: object): string {
	return text.replace(/\$\{\{([\s\S]*?)\}\}/g, (_, expression: string) =>
		String(evaluate(expression, github, inputs))
	);
}

/** The jobs a trigger starts, with the concurrency group its run waits in. */
function started(schedule: string | undefined, job: string | undefined) {
	const github = { repository: 'ogygiajs/ogygia', event: { schedule } };
	const inputs = { job };
	const group = interpolate(doc.concurrency.group, github, inputs);
	const names = Object.entries(doc.jobs)
		.filter(([, j]) => evaluate(j.if, github, inputs) === true)
		.map(([name]) => name);
	return { group, names };
}

const triggers = [
	...doc.on.schedule.map((s) => ({ label: `cron ${s.cron}`, ...started(s.cron, undefined) })),
	...Object.keys(doc.jobs).map((name) => ({
		label: `dispatch ${name}`,
		...started(undefined, name)
	}))
];

test('every scheduled and manual trigger starts exactly one dst job', () => {
	assert.equal(triggers.length, doc.on.schedule.length + Object.keys(doc.jobs).length);
	for (const t of triggers) assert.equal(t.names.length, 1, `${t.label}: ${t.names.join(', ')}`);
});

test("a dst job never waits in another job's concurrency group, so one cannot push it out of the single pending slot", () => {
	const by_group = new Map<string, string[]>();
	for (const t of triggers) {
		const jobs = by_group.get(t.group) ?? [];
		if (!jobs.includes(t.names[0]!)) jobs.push(t.names[0]!);
		by_group.set(t.group, jobs);
	}
	for (const [group, jobs] of by_group)
		assert.equal(jobs.length, 1, `group ${group} is shared by ${jobs.join(', ')}`);
});

test('a dst run waits for the running one of its job and never cancels it', () => {
	assert.equal(doc.concurrency['cancel-in-progress'], false);
});
