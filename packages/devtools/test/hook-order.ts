import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build, createServer, type Plugin } from 'vite';

type EndHook = 'writeBundle' | 'closeBundle';

type Handler = (this: unknown, ...args: unknown[]) => unknown;

/** where the notes go; a dev server closes each of its environments at once, so notes are kept for
 *  the client's alone */
function note(ran: string[], ctx: unknown, what: string): void {
	const env = (ctx as { environment?: { name?: string } } | null)?.environment?.name;
	if (env === undefined || env === 'client') ran.push(what);
}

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
				note(ran, this, 'ours starts');
				await shipped.handler.call(this, ...args);
			}
		}
	};
}

/** another plugin's `hook`, with `order` (none when undefined), that awaits a timer before it is over */
function other(hook: EndHook, ran: string[], order?: 'pre'): Plugin {
	async function handler(this: unknown) {
		note(ran, this, 'other starts');
		await new Promise((done) => setTimeout(done, 50));
		note(ran, this, 'other over');
	}
	return { name: 'other', [hook]: order ? { order, handler } : handler };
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

/** Starts and closes a real Vite dev server with a plugin whose `closeBundle` is `order: 'pre'` and
 *  awaits a timer listed first, then `ours`. Returns what ran on close, in the order it ran. */
export function dev_close_order(ours: Plugin): Promise<string[]> {
	const ran: string[] = [];
	return in_temp(async (dir) => {
		const server = await createServer({
			configFile: false,
			logLevel: 'silent',
			root: dir,
			server: { middlewareMode: true, ws: false, watch: null },
			plugins: [other('closeBundle', ran, 'pre'), noting(ours, 'closeBundle', ran)]
		});
		await server.close();
		return ran;
	});
}
