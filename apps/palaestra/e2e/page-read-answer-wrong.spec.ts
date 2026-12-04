// The safety nets under the build's answers. When its answer to "does this region read its page"
// is wrong, the rule `rule_hole_page_read_unpredicted` says so; when its answer for the keys a server
// load returns is wrong (a lookup skipped a load that returns a key its holes read), the rule
// `rule_page_lookup_key_skipped` does. Each case copies the suite's own build, rewrites one answer in
// the copy, serves it, and reads what that server said.
// Usage: pnpm exec playwright test page-read-answer-wrong
import { cpSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { E2E_BUILD_ENV, E2E_OUT_DIR } from '@ogygia/tooling/e2e/build.ts';
import { said_rules } from '@ogygia/tooling/e2e/server-log.ts';
import { spawn_server, port, type SpawnedServer } from '@ogygia/tooling/e2e/servers.ts';
import { PUBLIC_OG_REGION } from './_public-env.ts';

const palaestra = fileURLToPath(new URL('..', import.meta.url));
const WRONG_DIR = `${E2E_OUT_DIR}-wrong-answer`;
const NODES_DIR = `${E2E_OUT_DIR}-wrong-nodes`;
const NODES_RE =
	/(route_page_nodes = \(\(\) => \{\s*try \{\s*return JSON\.parse\(")((?:[^"\\]|\\.)*)("\))/;
const ANSWER_RE =
	/(region_reads_page_data = \(\(\) => \{\s*try \{\s*return JSON\.parse\(")((?:[^"\\]|\\.)*)("\))/;

/** Every `.js` file under `dir`. */
function scripts(dir: string): string[] {
	const out: string[] = [];
	for (const name of readdirSync(dir)) {
		const at = join(dir, name);
		if (statSync(at).isDirectory()) out.push(...scripts(at));
		else if (name.endsWith('.js')) out.push(at);
	}
	return out;
}

/** Rewrite the build's answer in the copy: every region reads nothing (`true`, or the keys it
 *  reads, become `false`). How many it flipped. */
function answer_everything_reads_nothing(server_dir: string): number {
	let flipped = 0;
	for (const file of scripts(server_dir)) {
		const code = readFileSync(file, 'utf8');
		const m = ANSWER_RE.exec(code);
		if (!m) continue;
		const wrong = m[2].replaceAll(/:(?:true\b|\[[^\]]*\])/g, () => {
			flipped++;
			return ':false';
		});
		writeFileSync(file, code.replace(ANSWER_RE, `$1${wrong}$3`));
	}
	return flipped;
}

/** Rewrite the build's answer in the copy: every server load returns no keys. How many it emptied. */
function answer_every_load_returns_nothing(server_dir: string): number {
	let emptied = 0;
	for (const file of scripts(server_dir)) {
		const code = readFileSync(file, 'utf8');
		const m = NODES_RE.exec(code);
		if (!m) continue;
		const wrong = m[2].replaceAll(/\[\\"[^\]]*\]/g, () => {
			emptied++;
			return '[]';
		});
		writeFileSync(file, code.replace(NODES_RE, `$1${wrong}$3`));
	}
	return emptied;
}

/** The suite's build copied to `dir`, rewritten by `rewrite`, served on `at`. */
async function serve_copy(dir: string, at: number, rewrite: (server_dir: string) => number) {
	const copy = join(palaestra, dir);
	rmSync(copy, { recursive: true, force: true });
	cpSync(join(palaestra, E2E_OUT_DIR), copy, { recursive: true });
	const changed = rewrite(join(copy, 'output', 'server'));
	const srv = await spawn_server({
		cmd: 'node',
		args: ['node_modules/vite/bin/vite.js', 'preview', '--port', String(at), '--strictPort'],
		cwd: palaestra,
		app: null,
		env: {
			...E2E_BUILD_ENV,
			OGYGIA_E2E_OUT_DIR: dir,
			PUBLIC_OG_REGION,
			ORIGIN: `http://localhost:${at}`
		},
		url: `http://localhost:${at}/`,
		timeout_ms: 60_000
	});
	return { srv, changed };
}

test.describe('a wrong build answer', () => {
	const PORT = port(3108);
	let srv: SpawnedServer | undefined;
	let flipped = 0;
	test.beforeAll(async () => {
		({ srv, changed: flipped } = await serve_copy(
			WRONG_DIR,
			PORT,
			answer_everything_reads_nothing
		));
	});
	test.afterAll(async () => {
		await srv?.kill();
		rmSync(join(palaestra, WRONG_DIR), { recursive: true, force: true });
	});

	test('a hole reading page.data through a barrel, answered "reads nothing", breaks the rule naming the key and the page', async ({
		page
	}) => {
		expect(flipped, 'the copy had regions answered as reading their page').toBeGreaterThan(0);
		const at = `/page-facts-count/wrong-${Date.now()}/answer`;
		await page.goto(`http://localhost:${PORT}${at}`);
		await expect(page.locator('[data-pfa="locale"]')).toHaveText('no page data');
		await expect
			.poll(() => said_rules(srv!.logs.join('\n')))
			.toContain(`rule_hole_page_read_unpredicted: page.data.locale on ${at}`);
	});
});

test.describe('a wrong build answer for a load’s keys', () => {
	const PORT = port(3109);
	let srv: SpawnedServer | undefined;
	let emptied = 0;
	test.beforeAll(async () => {
		({ srv, changed: emptied } = await serve_copy(
			NODES_DIR,
			PORT,
			answer_every_load_returns_nothing
		));
	});
	test.afterAll(async () => {
		await srv?.kill();
		rmSync(join(palaestra, NODES_DIR), { recursive: true, force: true });
	});

	test('a lookup that skips the page load a hole reads a key of breaks the rule naming the key and the page', async ({
		page
	}) => {
		expect(emptied, 'the copy had loads answered with their keys').toBeGreaterThan(0);
		const at = `/page-facts-count/wrong-${Date.now()}/both`;
		await page.goto(`http://localhost:${PORT}${at}`);
		await expect(page.locator('[data-pfc="locale"]')).toHaveText('en');
		await expect(page.locator('[data-pfc="heavy"]')).toHaveText('no page data');
		await expect
			.poll(() => said_rules(srv!.logs.join('\n')))
			.toContain(`rule_page_lookup_key_skipped: page.data.heavy on ${at}`);
	});
});
