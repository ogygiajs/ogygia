import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build, type Plugin } from 'vite';
import { remove_dir } from './remove-dir.ts';

type EndHook = 'writeBundle' | 'closeBundle';

type Handler = (this: unknown, ...args: unknown[]) => unknown;

/** Runs a real Vite build of one module with `ours` (one of the plugin's own, its `hook` kept as it
 *  ships, only its handler wrapped to note when it starts) listed first, then a plugin standing in
 *  for Kit 2's: its `hook` has no order, as Kit's writeBundle (prerender) and closeBundle (adapter)
 *  have none, and awaits a timer before it is over. Returns what ran, in the order it ran. */
export async function end_order(ours: Plugin, hook: EndHook): Promise<string[]> {
	const ran: string[] = [];
	const shipped = ours[hook] as { handler: Handler } | undefined;
	if (!shipped || typeof shipped !== 'object')
		throw new Error(`${ours.name} has no ${hook} object`);
	const wrapped: Plugin = {
		name: ours.name,
		[hook]: {
			...shipped,
			async handler(this: unknown, ...args: unknown[]) {
				ran.push('ours starts');
				await shipped.handler.call(this, ...args);
			}
		}
	};
	const kit: Plugin = {
		name: 'kit-stand-in',
		async [hook]() {
			ran.push('kit starts');
			await new Promise((done) => setTimeout(done, 50));
			ran.push('kit over');
		}
	};
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-image-end-order-'));
	try {
		const entry = path.join(dir, 'entry.js');
		fs.writeFileSync(entry, 'export const a = 1;\n');
		await build({
			configFile: false,
			logLevel: 'silent',
			root: dir,
			plugins: [wrapped, kit],
			build: {
				outDir: path.join(dir, 'out'),
				minify: false,
				lib: { entry, formats: ['es'], fileName: 'entry' }
			}
		});
	} finally {
		remove_dir(dir);
	}
	return ran;
}
