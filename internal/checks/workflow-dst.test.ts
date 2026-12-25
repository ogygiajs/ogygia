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

/**
 * What a condition (or the inside of a `${{ }}`) says for one trigger. Only the operators dst.yml
 * uses (`==`, `!=`, `&&`, `||`, parentheses, string literals) and the `github` and `inputs`
 * contexts are read; anything else throws.
 */
function evaluate(expression: string, github: object, inputs: object): unknown {
	const outside_strings = expression.replace(/'[^']*'/g, "''");
	assert.match(
		outside_strings,
		/^[\w\s.=!&|()']*$/,
		`an expression this test cannot read: ${expression}`
	);
	return new Function('github', 'inputs', `return (${expression});`)(github, inputs);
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
	for (const t of triggers) assert.equal(t.names.length, 1, `${t.label}: ${t.names}`);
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
