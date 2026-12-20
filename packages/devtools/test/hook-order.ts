import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build, type Plugin } from 'vite';

type EndHook = 'writeBundle' | 'closeBundle';

type Handler = (this: unknown, ...args: unknown[]) => unknown;

/** `ours` with its `hook` kept as it ships, only its handler wrapped to note when it starts */
function noting(ours: Plugin, hook: EndHook, ran: string[]): Plugin {
	const shipped = ours[hook] as { handler: Handler } | undefined;
	if (!shipped || typeof shipped !== 'object')
		throw new Error(`${ours.name} has no ${hook} object`);
	return {
		name: ours.name,
		[hook]: {
			...shipped,
			async handler(this: unknown, ...args: unknown[]) {
				ran.push('ours starts');
				await shipped.handler.call(this, ...args);
			}
		}
	};
}

/** another plugin's `hook`, with no order, that awaits a timer before it is over */
function other(hook: EndHook, ran: string[]): Plugin {
	async function handler() {
		ran.push('other starts');
		await new Promise((done) => setTimeout(done, 50));
		ran.push('other over');
	}
	return { name: 'other', [hook]: handler };
}

function in_temp<T>(run: (dir: string) => Promise<T>): Promise<T> {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-devtools-end-order-'));
	return run(dir).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}

/** Runs a real Vite build of one module with `ours` listed first, then a plugin standing in for
 *  Kit 2's: its `hook` has no order and awaits a timer before it is over. Returns what ran, in the
 *  order it ran. */
export function build_end_order(ours: Plugin, hook: EndHook): Promise<string[]> {
	const ran: string[] = [];
	return in_temp(async (dir) => {
		const entry = path.join(dir, 'entry.js');
		fs.writeFileSync(entry, 'export const a = 1;\n');
		await build({
			configFile: false,
			logLevel: 'silent',
			root: dir,
			plugins: [noting(ours, hook, ran), other(hook, ran)],
			build: {
				outDir: path.join(dir, 'out'),
				minify: false,
				lib: { entry, formats: ['es'], fileName: 'entry' }
			}
		});
		return ran;
	});
}
