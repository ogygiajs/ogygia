// The agent-docs reference check (./doc-refs.ts), on small made-up repositories and on this one.
// Run by plain node: `node --test internal/checks/doc-refs.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { as_path, check_doc_refs, git_repo, type Repo } from './doc-refs.ts';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

/** What every made-up repository holds, so a test of one rule is not a repository with nothing to
 *  check: one formal promise, quoting the machine README. */
const BASE: Record<string, string> = {
	'internal/formal/promises/P.tla': '\\* "Waits that never hang."\n',
	'packages/machine/README.md': '- **Waits that never hang.** A wait settles.\n'
};
const repo = (own: Record<string, string>, ignored: readonly string[] = []): Repo => {
	const files = { ...BASE, ...own };
	return {
		files: Object.keys(files),
		read: (file) => files[file],
		ignored: (paths) => new Set(paths.filter((p) => ignored.some((i) => p.startsWith(i))))
	};
};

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
			'apps/b/README.md': '# Top\n'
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

test('a cited section must be a heading in the note: §N, "Heading", #anchor, Rung N', () => {
	const note = dedent`
		# Note

		## 4. Stamps

		## The differential

		### Rung 0: events
	`;
	const ok = check_doc_refs(
		repo({
			'internal/notes/n.md': note,
			'packages/a/src/a.ts': dedent`
				// internal/notes/n.md §4, internal/notes/n.md "The differential",
				// internal/notes/n.md#the-differential and internal/notes/n.md, Rung 0.
			`
		})
	);
	assert.deepEqual(ok, []);
	const gone = check_doc_refs(
		repo({
			'internal/notes/n.md': note,
			'packages/a/src/a.ts': dedent`
				// internal/notes/n.md §11, internal/notes/n.md "The random app",
				// see [the note](../../../internal/notes/n.md), "The real-browser tier";
				// internal/notes/n.md#facets and internal/notes/n.md, Rung 5.
			`
		})
	);
	assert.deepEqual(gone, [
		'packages/a/src/a.ts:1: cites §11 of `internal/notes/n.md`, which has no such heading',
		'packages/a/src/a.ts:1: cites "The random app" of `internal/notes/n.md`, which has no such heading',
		'packages/a/src/a.ts:2: cites "The real-browser tier" of `internal/notes/n.md`, which has no such heading',
		'packages/a/src/a.ts:3: cites #facets of `internal/notes/n.md`, which has no such heading',
		'packages/a/src/a.ts:3: cites Rung 5 of `internal/notes/n.md`, which has no such heading'
	]);
});

test('a quoted file name in code or JSON is no citation', () => {
	const problems = check_doc_refs(
		repo({
			'AGENTS.md': '# x\n',
			'packages/a/package.json': '{ "files": ["README.md", "dist"] }\n',
			'packages/a/src/a.ts': 'const name = \'README.md\', other = "x";\n'
		})
	);
	assert.deepEqual(problems, []);
});

test('a markdown link in an agent doc resolves from its folder, and its anchor is a heading', () => {
	const problems = check_doc_refs(
		repo({
			'internal/notes/a.md': dedent`
				# A

				See [b](b.md), [b's part](./b.md#part), [gone](../heisenbench/GONE.md),
				[no part](b.md#nothing), [the site](https://example.com/x.md), [here](#a) and [there](#b).
				Also \`../notes/b.md\` and \`../notes/missing.md\`.
			`,
			'internal/notes/b.md': dedent`
				# B

				## Part
			`
		})
	);
	assert.deepEqual(problems, [
		'internal/notes/a.md:4: the link to `#b` names no heading in this doc',
		'internal/notes/a.md:4: cites #nothing of `internal/notes/b.md`, which has no such heading',
		'internal/notes/a.md:5: `internal/notes/missing.md` does not exist',
		'internal/notes/a.md:3: the link to `internal/heisenbench/GONE.md` names nothing'
	]);
});

test('a README an agent doc names is read as an agent doc too', () => {
	const problems = check_doc_refs(
		repo({
			'AGENTS.md': '- `packages/machine/README.md`: every primitive.\n',
			'packages/machine/README.md':
				'- **Waits that never hang.** See `packages/machine/src/gone.ts`.\n'
		})
	);
	assert.deepEqual(problems, [
		'packages/machine/README.md:1: `packages/machine/src/gone.ts` does not exist'
	]);
});

test('a path git ignores (build output) is not a missing file', () => {
	const files = {
		'CONTRIBUTING.md': 'Read `packages/core/dist/runtime.js` and `internal/sim/results.json`.\n',
		'packages/core/src/a.ts': '',
		'internal/sim/src/a.ts': ''
	};
	assert.equal(check_doc_refs(repo(files)).length, 2);
	assert.deepEqual(check_doc_refs(repo(files, ['packages/core/dist', 'internal/sim/results'])), []);
});

test('a line a formal promise quotes must still be in the machine README or its JSDoc', () => {
	const promise = dedent`
		\\* "Waits that never hang." / take(): "Takes it now, or \`null\` when it is held."
		\\* "One flight per key ... shared by every caller."
		Spec == TRUE
	`;
	const files = {
		'AGENTS.md': '# x\n',
		'internal/formal/promises/P.tla': promise,
		'packages/machine/src/lock.ts': '/** Takes it now, or `null` when it is held. */\n'
	};
	assert.deepEqual(check_doc_refs(repo(files)), [
		'internal/formal/promises/P.tla:2: quotes "One flight per key", which the docs a promise may quote no longer say. A promise quotes the docs; if they do not say it, ask the owner before writing it',
		'internal/formal/promises/P.tla:2: quotes "shared by every caller", which the docs a promise may quote no longer say. A promise quotes the docs; if they do not say it, ask the owner before writing it'
	]);
});

test('a promise may quote AGENTS.md, a note, the public docs, a changelog and package JSDoc, a quoted block too', () => {
	const promise = dedent`
		\\* "A wait never hangs." / "wakes nothing." / "told as its wake starts"
		\\* "share one retry budget" / "is handed back, not spent" / "on no page"
		Spec == TRUE
	`;
	const files = {
		'AGENTS.md': 'A wait never hangs.\n',
		'internal/notes/flows/w.md': dedent`
			> An island wakes once. A region that left the page
			> wakes nothing.
		`,
		'apps/docs/src/content/docs/a/+doc.svx': '`regionMount` is told as its wake starts.\n',
		'packages/core/CHANGELOG.md': '- Failing regions share one retry budget.\n',
		'packages/core/src/r.ts': dedent`
			/** A try that sent nothing
			 *  is handed back, not spent. */
		`,
		'internal/formal/promises/P.tla': promise
	};
	assert.deepEqual(check_doc_refs(repo(files)), [
		'internal/formal/promises/P.tla:2: quotes "on no page", which the docs a promise may quote no longer say. A promise quotes the docs; if they do not say it, ask the owner before writing it'
	]);
});

test('a quote found only in FORMAL.md, which retells the promises, is no doc a promise may quote', () => {
	const files = {
		'internal/notes/FORMAL.md': 'Each promise says: a wait never hangs.\n',
		'internal/formal/promises/P.tla': '\\* "a wait never hangs"\n'
	};
	assert.deepEqual(check_doc_refs(repo(files)), [
		'internal/formal/promises/P.tla:1: quotes "a wait never hangs", which the docs a promise may quote no longer say. A promise quotes the docs; if they do not say it, ask the owner before writing it'
	]);
});

test('a quote found only in source code or a line comment, not its JSDoc, is no doc a promise may quote', () => {
	const files = {
		'AGENTS.md': '',
		'packages/core/src/w.ts': dedent`
			/** Waits for its turn. */
			// a wait never hangs
			const note = 'one flight per key';
		`,
		'internal/formal/promises/P.tla':
			'\\* "Waits for its turn" / "a wait never hangs" / "one flight per key"\n'
	};
	assert.deepEqual(check_doc_refs(repo(files)), [
		'internal/formal/promises/P.tla:1: quotes "a wait never hangs", which the docs a promise may quote no longer say. A promise quotes the docs; if they do not say it, ask the owner before writing it',
		'internal/formal/promises/P.tla:1: quotes "one flight per key", which the docs a promise may quote no longer say. A promise quotes the docs; if they do not say it, ask the owner before writing it'
	]);
});

test("a promise may quote a message's words, which its /e page prints, but not the code around them", () => {
	const files = {
		'AGENTS.md': '',
		'packages/core/src/messages/core.ts': dedent`
			const gone = 'the region is gone';
			export const ERRORS = {
				x: { text: () => prose\`
					region threw while it rendered, so it is taken down; \\\`x\\\` goes on
				\` }
			};
		`,
		'internal/formal/promises/P.tla':
			'\\* "so it is taken down; x goes on" / "the region is gone"\n'
	};
	assert.deepEqual(check_doc_refs(repo(files)), [
		'internal/formal/promises/P.tla:1: quotes "the region is gone", which the docs a promise may quote no longer say. A promise quotes the docs; if they do not say it, ask the owner before writing it'
	]);
});

test('the parts of a quote cut with an ellipsis are found in order in one doc, not one here and one there', () => {
	const promise = dedent`
		\\* "One flight ... per key." / "shared by ... every caller." / "wakes ... nothing."
		Spec == TRUE
	`;
	const files = {
		'AGENTS.md': '# x\n',
		'internal/formal/promises/P.tla': promise,
		'packages/machine/README.md':
			'nothing first. One flight per key. For every caller, shared by all.\n',
		'packages/machine/src/a.ts': '/** It wakes. */\n'
	};
	assert.deepEqual(check_doc_refs(repo(files)), [
		'internal/formal/promises/P.tla:1: quotes "shared by ... every caller", whose parts no one doc a promise may quote says in that order. A promise quotes the docs; if they do not say it, ask the owner before writing it',
		'internal/formal/promises/P.tla:1: quotes "wakes ... nothing", whose parts no one doc a promise may quote says in that order. A promise quotes the docs; if they do not say it, ask the owner before writing it'
	]);
});

test('a repository with no agent doc or no promise fails: there is nothing to check', () => {
	assert.deepEqual(check_doc_refs({ files: ['a.ts'], read: () => '' }), [
		'no agent doc found (AGENTS.md, CONTRIBUTING.md, …)',
		'no formal promise found in internal/formal/promises/'
	]);
});

test("this repository's agent docs name only what exists", () => {
	assert.deepEqual(check_doc_refs(git_repo()), []);
});
