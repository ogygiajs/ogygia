// Builds the app in the working folder through Vite's builder API, under watch: unlike the command
// line, it stays up when the first build fails, so the next edit rebuilds.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { createBuilder } from 'vite';

const FAILED = 'the first build failed:';

const vite = (await import(
	pathToFileURL(path.join(process.cwd(), 'node_modules/vite/dist/node/index.js')).href
)) as { createBuilder: typeof createBuilder };

const builder = await vite.createBuilder({ build: { watch: {} } }, null);
try {
	await builder.buildApp();
} catch (e) {
	console.log(`${FAILED} ${String(e)}`);
}
setInterval(() => {}, 60_000);
