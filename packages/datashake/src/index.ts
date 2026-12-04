import type { PageReads } from '@ogygia/compiler/vite';
import {
	account_page_imports,
	follow_pending_page_calls,
	mentions_page_store,
	page_data_keys_answer,
	read_file_sync,
	summarize_export,
	type AllReason,
	type PageKeys,
	type PendingCall
} from './analysis.ts';

const SCRIPT_MODULE_RE = /\.(?:[cm]?[jt]sx?)$/;

/** One build's answers (a plugin instance per configured `ogygia()`: Kit 2 builds each leg in its
 *  own). `read` is the build's file reader, threaded in so this stays testable. */
export function page_reads(read: (file: string) => string | null = read_file_sync): PageReads {
	const state = {
		page_keys: new Map<string, PageKeys>(),
		page_key_reasons: new Map<string, AllReason>(),
		page_pending: new Map<string, PendingCall[]>(),
		page_route: new Set<string>(),
		page_none: new Set<string>(),
		page_imports: new Map<string, string[] | null>()
	};
	const kind_of = (id: string): 'svelte' | 'script' =>
		id.endsWith('.svelte') ? 'svelte' : 'script';
	return {
		module(id, code) {
			if (!mentions_page_store(code)) return;
			if (!id.endsWith('.svelte') && !SCRIPT_MODULE_RE.test(id)) return;
			const { keys, reason, pending, route, none, imports } = page_data_keys_answer(
				code,
				id,
				kind_of(id)
			);
			if (none) state.page_none.add(id);
			else state.page_none.delete(id);
			if (none || (keys !== null && keys !== 'all')) state.page_imports.set(id, imports);
			else state.page_imports.delete(id);
			if (keys !== null) state.page_keys.set(id, keys);
			if (reason) state.page_key_reasons.set(id, reason);
			if (pending.length) state.page_pending.set(id, pending);
			else state.page_pending.delete(id);
			if (route) state.page_route.add(id);
			else state.page_route.delete(id);
		},
		async settle(resolve) {
			await follow_pending_page_calls(state, resolve, read);
			await account_page_imports(state, resolve);
		},
		keys(id) {
			if (state.page_pending.has(id) || state.page_imports.has(id)) return 'unknown';
			const k = state.page_keys.get(id);
			if (k === undefined) return null;
			return k === 'all' ? 'unknown' : k;
		},
		route: (id) =>
			state.page_pending.has(id) || state.page_imports.has(id) || state.page_route.has(id),
		none: (id) => state.page_none.has(id) && !state.page_imports.has(id),
		why: (id) => state.page_key_reasons.get(id) ?? null,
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
