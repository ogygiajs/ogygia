// Builds the app in the working folder through Vite's builder API. `watch` (the default): under
// watch; unlike the command line, it stays up when the first build fails, so the next edit rebuilds.
// `again`: one builder is asked for an app build three times, whatever the one before it did.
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

async function again(): Promise<void> {
	const builder = await vite.createBuilder({}, null);
	for (const name of ['first', 'second', 'third'])
		await builder.buildApp().then(
			() => console.log(`${name} resolved`),
			(e: unknown) => console.log(`${name} rejected: ${String((e as Error).message)}`)
		);
	process.exit(0);
}

await (process.argv[2] === 'again' ? again() : watch());
