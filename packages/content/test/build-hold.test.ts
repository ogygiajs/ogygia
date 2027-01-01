import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test } from 'vitest';
import { dedent } from '@ogygia/core/plugin/utils';
import { HELD_MARK } from './_build-hold.ts';

const HOLD = fileURLToPath(new URL('./_build-hold.ts', import.meta.url));
const VITE = fs.realpathSync(fileURLToPath(new URL('../node_modules/vite', import.meta.url)));
const BUILD_MS = 30_000;
const HELD = dedent`
	import { shared } from './shared.js';
	export const held = shared;
`;
const SHARED = 'export const shared = 1;';

const apps: string[] = [];
afterEach(() => {
	for (const app of apps.splice(0)) fs.rmSync(app, { recursive: true, force: true });
});

type Built = { finished: boolean; status: number | null; output: string; held: boolean };

const CRAWLER = dedent`
	{
		name: 'crawler',
		async transform(_code, id) {
			if (id.endsWith('/src/entry.js'))
				await this.resolve('./held.js', id.replace(/entry\.js$/, 'one.js'));
			return null;
		}
	}
`;

function build(files: Record<string, string>, crawler = false): Built {
	const app = fs.mkdtempSync(path.join(os.tmpdir(), 'og-content-build-hold-'));
	apps.push(app);
	fs.mkdirSync(path.join(app, 'node_modules'));
	fs.symlinkSync(VITE, path.join(app, 'node_modules', 'vite'));
	for (const [name, text] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(app, name)), { recursive: true });
		fs.writeFileSync(path.join(app, name), text);
	}
	fs.writeFileSync(
		path.join(app, 'vite.config.mjs'),
		dedent`
			import { hold } from ${JSON.stringify(HOLD)};

			export default {
				logLevel: 'error',
				build: {
					lib: { entry: 'src/entry.js', formats: ['es'] },
					rolldownOptions: { external: [/^node:/] }
				},
				plugins: [
					hold('test-hold', {
						before_resolve: (source) => (source === './held.js' ? ['/src/shared.js'] : []),
						before_load: (id) =>
							id.endsWith('/src/shared.js') ? ['holding ' + id.slice(0, -'shared.js'.length) + 'one.js'] : [],
						after_transform: (id) => (id.endsWith('/src/shared.js') ? ['/src/shared.js'] : [])
					}),
					${crawler ? CRAWLER : ''}
				]
			};
		`
	);
	const res = spawnSync('node', ['node_modules/vite/bin/vite.js', 'build'], {
		cwd: app,
		encoding: 'utf8',
		timeout: BUILD_MS
	});
	return {
		finished: res.error === undefined,
		status: res.status,
		output: `${res.stdout}${res.stderr}`,
		held: fs.existsSync(path.join(app, HELD_MARK))
	};
}

test(
	'a held build whose gate only the held import itself could open fails, naming what it waited for, instead of waiting forever (#2343)',
	() => {
		const built = build({
			'src/entry.js': dedent`
				import 'node:fs';
				import { held } from './held.js';
				import('./late.js');
				console.log(held);
			`,
			'src/held.js': HELD,
			'src/shared.js': SHARED,
			'src/late.js': 'export const late = 2;'
		});

		expect(built.finished, `the build did not finish:\n${built.output}`).toBe(true);
		expect(built.held, built.output).toBe(true);
		expect(built.status, built.output).not.toBe(0);
		expect(built.output).toContain('/src/shared.js');
		expect(built.output).toContain('went idle');
	},
	BUILD_MS * 2
);

const OPENED_ELSEWHERE: Record<string, string> = {
	'src/entry.js': dedent`
		import 'node:fs';
		import { one } from './one.js';
		import { other } from './other.js';
		console.log(one, other);
	`,
	'src/one.js': "export { held as one } from './held.js';",
	'src/held.js': HELD,
	'src/other.js': dedent`
		import { shared } from './shared.js';
		export const other = shared;
	`,
	'src/shared.js': SHARED
};

test(
	'a held build whose gate another importer opens waits for it, then finishes',
	() => {
		const built = build(OPENED_ELSEWHERE);

		expect(built.finished, `the build did not finish:\n${built.output}`).toBe(true);
		expect(built.status, built.output).toBe(0);
		expect(built.held, built.output).toBe(true);
	},
	BUILD_MS * 2
);

test(
	"a held build holds only the bundler's own import, never a resolve another plugin asks for from inside a transform (#2343: ogygia's export index resolved ./Region.svelte from core's internal.js and the held resolve stopped the client build)",
	() => {
		const built = build(OPENED_ELSEWHERE, true);

		expect(built.finished, `the build did not finish:\n${built.output}`).toBe(true);
		expect(built.status, built.output).toBe(0);
		expect(built.held, built.output).toBe(true);
	},
	BUILD_MS * 2
);
