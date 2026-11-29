// Builds the app in the working folder through Vite's builder API. `watch` (the default): under
// watch; unlike the command line, it stays up when the first build fails, so the next edit rebuilds.
// `overlap`: the same builder is asked for a second app build while the first one prerenders and
// again while its adapter runs (the `rendering` and `adapting` files say when), then once more when
// it is over and its output was read (the `read` file says when).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { createBuilder } from 'vite';

const FAILED = 'the first build failed:';

const vite = (await import(
	pathToFileURL(path.join(process.cwd(), 'node_modules/vite/dist/node/index.js')).href
)) as { createBuilder: typeof createBuilder };

async function watch(): Promise<void> {
	const builder = await vite.createBuilder({ build: { watch: {} } }, null);
	try {
		await builder.buildApp();
	} catch (e) {
		console.log(`${FAILED} ${String(e)}`);
	}
	setInterval(() => {}, 60_000);
}

async function seen(file: string): Promise<void> {
	while (!fs.existsSync(file)) await new Promise((resolve) => setTimeout(resolve, 20));
}

async function overlap(): Promise<void> {
	const builder = await vite.createBuilder({}, null);
	const build = async (name: string): Promise<void> => {
		const result = await builder.buildApp().then(
			() => 'resolved',
			(e: unknown) => `rejected: ${String(e)}`
		);
		console.log(`${name} ${result}`);
	};
	const first = build('first');
	for (const at of ['rendering', 'adapting']) {
		await seen(at);
		await build(`while ${at}`);
		fs.writeFileSync(`${at}-on`, '');
	}
	await first;
	await seen('read');
	await build('after');
}

await (process.argv[2] === 'overlap' ? overlap() : watch());
