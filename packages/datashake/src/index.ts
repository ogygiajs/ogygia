import type { PageReads } from '@ogygia/compiler/vite';
import {
	account_page_imports,
	follow_pending_page_calls,
	mentions_page_store,
	page_data_keys_answer,
	page_data_keys_answers,
	read_file_sync,
	summarize_export,
	type PageKeys,
	type PendingReads,
	type Side
} from './analysis.ts';

const SCRIPT_MODULE_RE = /\.(?:[cm]?[jt]sx?)$/;
const SIDES: readonly Side[] = ['client', 'server'];

const side_reads = (): PendingReads => ({
	page_keys: new Map(),
	page_key_reasons: new Map(),
	page_pending: new Map(),
	page_route: new Set()
});

/** One build's answers (a plugin instance per configured `ogygia()`: Kit 2 builds each leg in its
 *  own). `read` is the build's file reader, threaded in so this stays testable. */
export function page_reads(read: (file: string) => string | null = read_file_sync): PageReads {
	const sides: Readonly<Record<Side, PendingReads>> = {
		client: side_reads(),
		server: side_reads()
	};
	const page_imports = new Map<string, string[] | null>();
	const { client, server } = sides;
	const kind_of = (id: string): 'svelte' | 'script' =>
		id.endsWith('.svelte') ? 'svelte' : 'script';
	return {
		module(id, code) {
			if (!mentions_page_store(code)) return;
			if (!id.endsWith('.svelte') && !SCRIPT_MODULE_RE.test(id)) return;
			const answers = page_data_keys_answers(code, id, kind_of(id));
			const pinned = SIDES.find((side) => {
				const k = answers[side].keys;
				return k !== null && k !== 'all';
			});
			if (pinned) page_imports.set(id, answers[pinned].imports);
			else page_imports.delete(id);
			for (const side of SIDES) {
				const state = sides[side];
				const { keys, reason, pending, route } = answers[side];
				if (keys !== null) state.page_keys.set(id, keys);
				if (reason) state.page_key_reasons.set(id, reason);
				if (pending.length) state.page_pending.set(id, pending);
				else state.page_pending.delete(id);
				if (route) state.page_route.add(id);
				else state.page_route.delete(id);
			}
		},
		async settle(resolve) {
			await follow_pending_page_calls(client, resolve, read);
			await account_page_imports(page_imports, [client, server], resolve);
		},
		wants: (code) => mentions_page_store(code),
		keys(id) {
			if (client.page_pending.has(id) || page_imports.has(id)) return 'unknown';
			const k = client.page_keys.get(id);
			if (k === undefined) return null;
			return k === 'all' ? 'unknown' : k;
		},
		server(id) {
			if (server.page_pending.has(id) || page_imports.has(id)) return 'unknown';
			const k = server.page_keys.get(id);
			if (k === undefined) return null;
			if (k === 'all') return 'unknown';
			return k.size > 0 || server.page_route.has(id);
		},
		server_keys(id) {
			if (server.page_pending.has(id) || page_imports.has(id)) return 'unknown';
			const k = server.page_keys.get(id);
			if (k === undefined) return null;
			return k === 'all' ? 'unknown' : k;
		},
		why: (id) => client.page_key_reasons.get(id) ?? server.page_key_reasons.get(id) ?? null,
		async dev(files, resolve) {
			const read_keys = new Set<string>();
			let all = false;
			let any = false;
			const why: { file: string; line: number | null; why: string }[] = [];
			const add = (k: PageKeys | null) => {
				if (k === null) return;
				any = true;
				if (k === 'all') all = true;
				else for (const x of k) read_keys.add(x);
			};
			for (const f of files) {
				const code = read(f);
				if (!code) continue;
				const a = page_data_keys_answer(code, f, kind_of(f));
				if (a.keys === 'all' && a.reason)
					why.push({ file: f, line: a.reason.line, why: a.reason.why });
				add(a.keys);
				for (const p of a.pending) {
					const target = (await resolve(p.specifier, f))?.id;
					const tcode = target ? read(target) : null;
					const s = tcode
						? summarize_export(tcode, target!, kind_of(target!), p.imported, p.arg)
						: 'all';
					if (s === 'all' || !(s instanceof Set)) {
						why.push({
							file: f,
							line: p.line,
							why: `the page is handed to ${p.imported}(), which the analysis cannot follow`
						});
						add('all');
					} else add(s);
				}
			}
			if (!any) return { keys: null, why };
			return { keys: all ? 'unknown' : [...read_keys], why };
		}
	};
}
