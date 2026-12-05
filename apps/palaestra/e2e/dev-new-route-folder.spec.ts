// A route folder added while dev runs is served without a restart, with its regions and its csr, as
// an editor writes it: each new file first empty, then its text (#2209).
// Usage: pnpm --filter palaestra e2e dev-new-route-folder
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dedent } from 'ogygia/plugin/utils';
import { test, expect, sleep } from '@ogygia/tooling/e2e';
import { KIT_BOOT_RE, REGION_TAG_RE } from '@ogygia/tooling/e2e/re.ts';
import { spawn_server, port, type SpawnedServer } from '@ogygia/tooling/e2e/servers.ts';

const palaestra = fileURLToPath(new URL('..', import.meta.url));
const PORT = port(3095);
const base = `http://127.0.0.1:${PORT}`;
const ROUNDS = 4;
const folder = (round: number) => join(palaestra, 'src', 'routes', `dev-new-route-${round}`);
const remove_folders = () => {
	for (let round = 0; round < ROUNDS; round++)
		rmSync(folder(round), { recursive: true, force: true });
};

const fetch_html = async (at: string) => {
	try {
		const res = await fetch(base + at, { headers: { accept: 'text/html' } });
		return { status: res.status, html: res.ok ? await res.text() : '' };
	} catch {
		return { status: 0, html: '' };
	}
};
/** Poll until the page answers 200 with HTML that satisfies `pred`; the last answer otherwise. */
async function wait_html(at: string, pred: (html: string) => boolean, ms = 30_000) {
	const start = Date.now();
	let last = await fetch_html(at);
	while (Date.now() - start < ms) {
		if (last.status === 200 && pred(last.html)) return { ok: true, ...last };
		await sleep(250);
		last = await fetch_html(at);
	}
	return { ok: false, ...last };
}

/** Writes `file` as an editor makes a new file: empty first, then its text. */
async function write_new(file: string, text: string) {
	writeFileSync(file, '');
	await sleep(5);
	writeFileSync(file, text);
}

let srv: SpawnedServer | undefined;

test.describe('a route folder added while dev runs (#2209)', () => {
	test.skip(
		({ browserName }) => browserName !== 'chromium',
		'it reads the dev server over fetch: no browser'
	);
	test.beforeAll(async () => {
		remove_folders();
		srv = await spawn_server({
			cmd: 'pnpm',
			args: [
				'--dir',
				palaestra,
				'dev',
				'--port',
				String(PORT),
				'--strictPort',
				'--host',
				'127.0.0.1'
			],
			cwd: palaestra,
			app: palaestra,
			url: `${base}/`,
			timeout_ms: 120_000
		});
	});
	test.afterAll(async () => {
		remove_folders();
		await srv?.kill();
	});

	test('is served with its regions and its csr, each file written empty then filled, without a restart', async () => {
		expect((await wait_html('/', () => true, 120_000)).ok, 'the dev server came up').toBe(true);
		for (let round = 0; round < ROUNDS; round++) {
			const csr = round % 2 === 1;
			const dir = folder(round);
			mkdirSync(dir, { recursive: true });
			const files: Array<[string, string]> = [
				['+page.ts', `export const csr = ${csr};\n`],
				[
					'+page.svelte',
					`${dedent`
						<script>
							import Counter from '$lib/Counter.svelte' with { wake: 'visible' };
						</script>

						<h1>new route ${round}</h1>
						<Counter />
					`}\n`
				]
			];
			if (round >= 2) files.reverse();
			for (const [name, text] of files) await write_new(join(dir, name), text);
			const at = `/dev-new-route-${round}`;
			const served = await wait_html(at, (h) =>
				csr
					? !REGION_TAG_RE.test(h) && KIT_BOOT_RE.test(h)
					: REGION_TAG_RE.test(h) && !KIT_BOOT_RE.test(h)
			);
			expect(
				served.ok,
				`round ${round} (csr=${csr}): ${at} answered ${served.status}, regions=${REGION_TAG_RE.test(served.html)} kit=${KIT_BOOT_RE.test(served.html)}`
			).toBe(true);
			expect(served.html).toContain(`new route ${round}`);
		}
	});
});
