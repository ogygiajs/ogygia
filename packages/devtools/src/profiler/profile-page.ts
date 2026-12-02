import { markup_text } from '@ogygia/core/internal/instruments';
import { scope } from '@ogygia/machine';
import { OgygiaError } from '../messages/report.ts';
import type { ProfileReport } from './digest.ts';

const TRAILING_SLASH_RE = /\/$/;
const WS_G = /\s+/g;
const HOLDER_LABEL: ReadonlyMap<string, string> = new Map([
	['window', 'recording window'],
	['background', 'background capture']
]);

/** Who holds the profiler's recorder, as its 409 says. */
export type BusyHolder = { kind: string; age_ms: number; stale: boolean };

/** Whether `res` sends a visitor without a session to `<base>/login`: a locked profiler's answer. */
export function sends_to_login(res: Response, base: string): boolean {
	if (res.status < 300 || res.status >= 400) return false;
	const to = res.headers.get('location');
	if (!to) return false;
	return new URL(to, base).pathname === new URL(`${base}/login`).pathname;
}

/** The holder a 409 names: null when it names none (an older profiler, or a body that is not its). */
export async function busy_holder(res: Response): Promise<BusyHolder | null> {
	try {
		const body = (await res.json()) as { holder?: BusyHolder | null };
		return body.holder ?? null;
		// oxlint-disable-next-line ogygia/no-silent-failures -- a 409 that names no holder is taken for a live one, and left alone
	} catch {
		return null;
	}
}

/** The words for who holds the recorder. */
export function holder_words(holder: BusyHolder | null): string {
	return holder
		? `a ${HOLDER_LABEL.get(holder.kind) ?? 'page profile'} started ${Math.round(holder.age_ms / 1000)}s ago`
		: 'another recording';
}

/**
 * Profile the server render of one page of a running app: the profiler records `runs` renders of
 * it and answers its report. Plain HTTP, nothing kept open: the whole call (its checks, the
 * recording, the report) has one deadline, `timeout` (default 90 s), and `signal` ends it sooner.
 *
 * ```ts
 * import { profileDigest, profilePage } from '@ogygia/devtools/report';
 * const report = await profilePage('http://localhost:4173/cart', { runs: 5 });
 * console.log(profileDigest(report));
 * ```
 *
 * It needs `devtools({ profiler: true })` in the app's vite.config, and the profiler's secret as
 * `key` (default `OGYGIA_PROFILER_SECRET` from the environment) where it has one. Profile a build
 * (`vite build && vite preview`) for real numbers; a dev server's are indicative. A recording
 * someone else holds is left alone (`devtools_profiler_busy`); a stale one, whose request died, is
 * cleared once and the page recorded again. The report's `links` are full URLs.
 */
export async function profilePage(
	url: string,
	options: {
		runs?: number;
		key?: string;
		base?: string;
		timeout?: number;
		signal?: AbortSignal;
	} = {}
): Promise<ProfileReport> {
	const u = new URL(url);
	const origin = u.origin;
	const route = u.pathname + u.search;
	const base = (options.base ?? '/__profiler').replace(TRAILING_SLASH_RE, '');
	const runs = Math.min(Math.max(Math.round(options.runs ?? 5), 1), 50);
	const key =
		options.key ?? (typeof process === 'undefined' ? '' : process.env.OGYGIA_PROFILER_SECRET) ?? '';
	const ms = options.timeout ?? 90_000;
	const key_h: Record<string, string> = key ? { 'x-profiler-key': key } : {};
	const { signal } = options;
	signal?.throwIfAborted();
	const call = scope();
	const ac = new AbortController();
	let timed_out = false;
	call.timeout(() => {
		timed_out = true;
		ac.abort();
	}, ms);
	if (signal) call.on(signal, 'abort', () => ac.abort());
	const ask = (path: string, init: RequestInit) =>
		fetch(`${origin}${path}`, { ...init, signal: ac.signal });
	const record_once = () => {
		const rec = new URL(`${origin}${base}/page`);
		rec.searchParams.set('p', route);
		rec.searchParams.set('format', 'json');
		rec.searchParams.set('runs', String(runs));
		return ask(rec.pathname + rec.search, {
			method: 'POST',
			headers: { accept: 'application/json', ...key_h }
		});
	};
	try {
		const pre = await ask(base, { redirect: 'manual', headers: key_h });
		// oxlint-disable-next-line ogygia/no-silent-failures -- only the status and Location are read
		await pre.body?.cancel().catch(() => {});
		if (pre.status === 404)
			throw new OgygiaError('devtools_profiler_not_mounted', { base, origin });
		if (sends_to_login(pre, origin + base))
			throw new OgygiaError('devtools_profiler_locked', { origin, key: key ? 'given' : '' });

		let res = await record_once();
		if (res.status === 409) {
			const holder = await busy_holder(res);
			if (holder?.stale !== true)
				throw new OgygiaError('devtools_profiler_busy', { origin, holder: holder_words(holder) });
			const reset = await ask(`${base}/reset`, {
				method: 'POST',
				redirect: 'manual',
				headers: key_h
			});
			// oxlint-disable-next-line ogygia/no-silent-failures -- only that the reset was answered matters
			await reset.body?.cancel().catch(() => {});
			res = await record_once();
			if (res.status === 409)
				throw new OgygiaError('devtools_profiler_busy', {
					origin,
					holder: holder_words(await busy_holder(res))
				});
		}
		if ((res.headers.get('content-type') ?? '').includes('application/json')) {
			const report = (await res.json()) as ProfileReport & {
				links?: Record<string, string | undefined>;
			};
			const links = report.links;
			if (links)
				for (const [name, link] of Object.entries(links))
					if (typeof link === 'string' && link.startsWith('/')) links[name] = origin + link;
			return report;
		}
		const body = markup_text(await res.text())
			.replace(WS_G, ' ')
			.trim()
			.slice(0, 300);
		if (res.status === 401 || res.status === 403)
			throw new OgygiaError('devtools_profiler_locked', { origin, key: key ? 'given' : '' });
		throw new OgygiaError('devtools_profiler_not_json', { status: res.status, body });
	} catch (e) {
		signal?.throwIfAborted();
		if (timed_out) throw new OgygiaError('devtools_profiler_timeout', { route, origin, ms });
		throw e;
	} finally {
		call.close();
	}
}
