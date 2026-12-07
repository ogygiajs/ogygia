// The agent-docs reference check (./doc-refs.ts), on small made-up repositories and on this one.
// Run by plain node: `node --test internal/checks/doc-refs.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { as_path, check_doc_refs, git_repo, type Repo } from './doc-refs.ts';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

const repo = (files: Record<string, string>): Repo => ({
	files: Object.keys(files),
	read: (file) => files[file]
});

test('a backticked path in an agent doc that is gone fails, by file and line', () => {
	const problems = check_doc_refs(
		repo({
			'AGENTS.md': dedent`
				# x

				See \`packages/a/src/gone.ts\` and \`packages/a/src/here.ts\`.
			`,
			'packages/a/src/here.ts': ''
		})
	);
	assert.deepEqual(problems, ['AGENTS.md:3: `packages/a/src/gone.ts` does not exist']);
});

test('a directory, a line suffix and a test name after the path all resolve', () => {
	const problems = check_doc_refs(
		repo({
			'CONTRIBUTING.md':
				'`packages/a/` `packages/a/src/x.ts:12` `packages/a/src/x.ts > a name` `apps/b/README.md#top`\n',
			'packages/a/src/x.ts': '',
			'apps/b/README.md': ''
		})
	);
	assert.deepEqual(problems, []);
});

test('placeholders, globs, app paths and plain words are not paths', () => {
	const top = new Set(['packages', 'apps', 'AGENTS.md']);
	for (const token of [
		'packages/<name>/src',
		'packages/*/bench/*.bench.ts',
		'src/routes/+page.svelte',
		'pnpm lint',
		'/abs/path.ts',
		'https://example.com/a.ts'
	])
		assert.equal(as_path(token, top), null, token);
	assert.equal(as_path('AGENTS.md', top), 'AGENTS.md');
});

test('a Test: line names a file that holds the test, a name wrapped over two lines too', () => {
	const ok = check_doc_refs(
		repo({
			'internal/notes/n.md': dedent`
				Test: \`e2e/a.spec.ts\` › \`the newest click
				wins\`.
			`,
			'e2e/a.spec.ts': "test('the newest click wins', () => {});"
		})
	);
	assert.deepEqual(ok, []);
	const renamed = check_doc_refs(
		repo({
			'internal/notes/n.md': 'Test: `e2e/a.spec.ts` › `the newest click wins`.\n',
			'e2e/a.spec.ts': "test('the last click wins', () => {});"
		})
	);
	assert.deepEqual(renamed, [
		'internal/notes/n.md: Test: `e2e/a.spec.ts` holds no test `the newest click wins`'
	]);
});

test('a Test: name the doc elides with … matches its parts in order', () => {
	const problems = check_doc_refs(
		repo({
			'internal/notes/n.md': 'Test: `e2e/a.spec.ts` › `a swap that throws …: it ends`.\n',
			'e2e/a.spec.ts': "test('a swap that throws mid-way: it ends', () => {});"
		})
	);
	assert.deepEqual(problems, []);
});

test('a note any file names must exist, wherever the mention is', () => {
	const problems = check_doc_refs(
		repo({
			'packages/a/src/x.ts': '/** Design: internal/notes/gone.md. */\n',
			'packages/a/README.md': 'See internal/notes/kept.md.\n',
			'internal/notes/kept.md': '# kept\n'
		})
	);
	assert.deepEqual(problems, ['packages/a/src/x.ts:1: `internal/notes/gone.md` does not exist']);
});

test('a paragraph the skill says twice fails; code blocks and table rows may repeat', () => {
	const line = '- Tracing: W3C `traceparent` continuity on every hop of the request.';
	const fence = ['```ts', 'const answer = await fetch(region_url, { method: "GET" });', '```'];
	const problems = check_doc_refs(
		repo({
			'.claude/skills/ogygia/SKILL.md': [line, ...fence, ...fence, line, ''].join('\n')
		})
	);
	assert.deepEqual(problems, ['.claude/skills/ogygia/SKILL.md:8: repeats line 1 word for word']);
});

test("this repository's agent docs name only what exists", () => {
	assert.deepEqual(check_doc_refs(git_repo()), []);
});
