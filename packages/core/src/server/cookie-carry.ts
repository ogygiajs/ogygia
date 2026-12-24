import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { bug } from 'anumana/code';
import { OgygiaError, warn } from '../messages/server.ts';
import { request_scope } from '../plugin/request-scope.ts';

const RULES =
	import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);

const CARRY = $machine<{ recording: {}; sent: {} }>()({
	name: 'cookie carry',
	initial: 'recording',
	steps: { recording: ['sent'], sent: [] }
});

type Given = Parameters<Cookies['set']>[2];
type Options = NonNullable<Given>;
type Written = readonly [name: string, value: string, options: Given];

const records = new WeakMap<Cookies, Written[]>();
const carries = new WeakMap<Cookies, CookieCarry>();
const in_process = new WeakMap<Response, Request>();
const PATH_RE = /;\s*Path=([^;]*)/i;
const HTML_RE = /\.html$/;
const HTML_DATA_SUFFIX = '.html__data.json';

function read_value(raw: string): string {
	if (!raw.includes('%')) return raw;
	try {
		return decodeURIComponent(raw);
		// oxlint-disable-next-line ogygia/no-silent-failures -- a value that is not URI-encoded is read as it came, as Kit reads it
	} catch {
		return raw;
	}
}

function header_cookies(request: Request): Map<string, string> {
	const out = new Map<string, string>();
	const str = request.headers.get('cookie') ?? '';
	let index = 0;
	while (index < str.length) {
		const eq = str.indexOf('=', index);
		if (eq === -1) break;
		let end = str.indexOf(';', index);
		if (end === -1) end = str.length;
		else if (end < eq) {
			index = str.lastIndexOf(';', eq - 1) + 1;
			continue;
		}
		const name = str.slice(index, eq).trim();
		if (!out.has(name)) {
			let raw = str.slice(eq + 1, end).trim();
			if (raw.charCodeAt(0) === 0x22) raw = raw.slice(1, -1);
			out.set(name, read_value(raw));
		}
		index = end + 1;
	}
	return out;
}

function set_before(request: Request, cookies: Cookies, recorded: ReadonlySet<string>): string[] {
	const sent = header_cookies(request);
	const now = new Map(cookies.getAll().map((c) => [c.name, c.value]));
	const names: string[] = [];
	for (const [name, value] of now)
		if (sent.get(name) !== value && !recorded.has(name)) names.push(name);
	for (const name of sent.keys()) if (!now.has(name) && !recorded.has(name)) names.push(name);
	return names;
}

function parsed_set_cookie(line: string, to: URL): Written | undefined {
	const parts = line.split(';').filter(Boolean);
	const pair = parts.shift();
	if (!pair) return undefined;
	const eq = pair.indexOf('=');
	const name = eq === -1 ? '' : pair.slice(0, eq);
	const value = eq === -1 ? pair : pair.slice(eq + 1);
	let path: string | undefined;
	const options: Omit<Options, 'path'> = {
		encode: (v: string) => v,
		httpOnly: false,
		secure: false,
		sameSite: false
	};
	for (const part of parts) {
		const at = part.indexOf('=');
		const key = (at === -1 ? part : part.slice(0, at)).trim().toLowerCase();
		const v = at === -1 ? '' : part.slice(at + 1).trim();
		if (key === 'expires') options.expires = new Date(v);
		else if (key === 'max-age') {
			const n = Number.parseInt(v, 10);
			if (!Number.isNaN(n)) options.maxAge = n;
		} else if (key === 'secure') options.secure = true;
		else if (key === 'httponly') options.httpOnly = true;
		else if (key === 'samesite') options.sameSite = v as Options['sameSite'];
		else if (key === 'partitioned') options.partitioned = true;
		else if (key === 'priority') options.priority = v as Options['priority'];
		else if (key === 'domain') options.domain = v;
		else if (key === 'path') path = v;
	}
	path ??= to.pathname.split('/').slice(0, -1).join('/') || '/';
	return [name, value, { ...options, path }];
}

/** One `set-cookie` header that joins several cookies with commas, split as Kit splits it
 *  (set-cookie-parser's `splitCookiesString`): a comma inside an `Expires` date stays. */
export function split_set_cookie(header: string): string[] {
	const out: string[] = [];
	let pos = 0;
	const blank = () => {
		while (pos < header.length && /\s/.test(header.charAt(pos))) pos++;
		return pos < header.length;
	};
	while (pos < header.length) {
		let start = pos;
		let split = false;
		while (blank()) {
			if (header.charAt(pos) !== ',') {
				pos++;
				continue;
			}
			const comma = pos;
			pos++;
			blank();
			const next = pos;
			while (pos < header.length && !'=;,'.includes(header.charAt(pos))) pos++;
			if (pos < header.length && header.charAt(pos) === '=') {
				split = true;
				pos = next;
				out.push(header.substring(start, comma));
				start = pos;
			} else pos = comma + 1;
		}
		if (!split || pos >= header.length) out.push(header.substring(start));
	}
	return out;
}

function set_cookies_of(headers: Headers): string[] {
	if (typeof headers.getSetCookie === 'function') return headers.getSetCookie();
	const header = headers.get('set-cookie');
	return header ? split_set_cookie(header) : [];
}

const AFTER_RESPONSE = 'Cannot use `cookies.set(...)` after the response has been generated';

/** Whether `error` is a cookie write refused because the answer that would carry it had left:
 *  ogygia's `cookie_after_answer`, or Kit's own after-response guard. */
export function refused_after_answer(error: unknown): boolean {
	if (!(error instanceof Error)) return false;
	if ((error as { code?: unknown }).code === 'cookie_after_answer') return true;
	// @why Kit's after-response guard throws a plain Error with only this message (test: packages/router/test/router-hook-order.test.ts › inside resolve, from a catch-all, renders with its id past Kit’s after-response guard)
	return error.message === AFTER_RESPONSE;
}

/**
 * The cookies a request sets, for an answer built outside Kit's `resolve`. Kit adds them to the
 * answers `resolve` builds (and to its own thrown redirects); a plugin that answers from the hook
 * without `resolve` (a route table from `@ogygia/router`) sends them from here, with `send`. The
 * handle starts recording as the request comes in, so it holds every cookie set from then on,
 * with `cookies.set` or copied by Kit's fetch from a sub-request the app answered (`served`): each once,
 * keyed as Kit keys it (domain, resolved path, encoded name), its last write winning, and a path
 * ending in `.html` sent for its data file too. When `resolve` answers instead, Kit sends them. A
 * write after the answer left is refused with `cookie_after_answer`, as Kit refuses one after its
 * response.
 */
export class CookieCarry {
	readonly #cookies: Cookies;
	readonly #request: Request;
	readonly #written: readonly Written[];
	readonly #m = $machine.$run(CARRY);

	private constructor(event: RequestEvent, written: readonly Written[]) {
		this.#cookies = event.cookies;
		this.#request = event.request;
		this.#written = written;
		request_scope(event.request).defer(() => this.#m.stop());
	}

	/** Starts recording `event`'s cookie writes, once per request; nothing off Kit (no cookies). */
	static start(event: RequestEvent | undefined): void {
		const cookies = event?.cookies;
		if (!cookies || records.has(cookies)) return;
		const written: Written[] = [];
		records.set(cookies, written);
		const set = cookies.set;
		cookies.set = (name, value, options) => {
			set.call(cookies, name, value, options);
			written.push([name, value, options]);
		};
		const kit_fetch = event.fetch;
		if (kit_fetch)
			(event as { fetch: typeof fetch }).fetch = (input, init) => {
				const answer = kit_fetch(input, init).then((res) => {
					const served = bug('any_subrequest')
						? (in_process.get(res) ?? new Request('http://example.com/sub'))
						: in_process.get(res);
					if (!served) return res;
					const to = new URL(served.url);
					for (const line of set_cookies_of(res.headers)) {
						const w = parsed_set_cookie(line, to);
						if (!w) continue;
						if (carries.has(cookies)) {
							if (bug('late_subrequest_dropped')) continue;
							throw new OgygiaError('cookie_after_answer', { name: w[0] });
						}
						if (!bug('subrequest_ignored')) written.push(w);
					}
					return res;
				});
				// oxlint-disable-next-line ogygia/no-silent-failures -- the caller holds `answer` and sees its rejection; this keeps an unawaited one from being reported unhandled, as Kit's own fetch does
				answer.catch(() => {});
				return answer;
			};
	}

	/** Marks `res` as the app's own answer to `event`, when `event` is a sub-request Kit's fetch
	 *  serves in process: the one answer whose cookies Kit copies into the request that fetched it.
	 *  Returns `res`. */
	static served(event: RequestEvent, res: Response): Response {
		if (event.isSubRequest) in_process.set(res, event.request);
		return res;
	}

	/** `res` with every cookie the request set, when it was recorded; as it is otherwise. Once per
	 *  request: the answer that leaves first carries them, and a cookie set after it is refused. */
	static send(event: RequestEvent, res: Response): Response {
		const cookies = event.cookies;
		let carry = carries.get(cookies);
		if (!carry) {
			const written = records.get(cookies);
			if (!written) return res;
			carry = new CookieCarry(event, written);
			carries.set(cookies, carry);
		}
		return carry.#send(res);
	}

	#send(res: Response): Response {
		if (!this.#m.$move('recording', 'sent')) {
			if (!bug('every_answer')) return res;
		}
		this.#cookies.set = (name) => {
			if (!bug('set_after_dropped')) throw new OgygiaError('cookie_after_answer', { name });
		};
		if (RULES) {
			const early = set_before(
				this.#request,
				this.#cookies,
				new Set(this.#written.map(([name]) => name))
			);
			if (early.length) warn('cookie_set_before_handle', { names: early.join(', ') });
		}
		if (this.#written.length === 0) return res;
		const last = new Map<string, readonly [Written, string, string]>();
		for (const w of this.#written) {
			const [name, value, options] = w;
			const line = this.#cookies.serialize(name, value, options);
			const path = PATH_RE.exec(line)?.[1] ?? '/';
			if (bug('first_wins')) {
				if (!last.has(`${options?.domain ?? ''}${path}?${encodeURIComponent(name)}`))
					last.set(`${options?.domain ?? ''}${path}?${encodeURIComponent(name)}`, [w, line, path]);
			} else if (bug('every_write')) last.set(`${last.size}`, [w, line, path]);
			else if (bug('by_name_alone')) last.set(`${encodeURIComponent(name)}`, [w, line, path]);
			else if (bug('no_domain')) last.set(`${path}?${encodeURIComponent(name)}`, [w, line, path]);
			else if (bug('raw_path'))
				last.set(`${options?.domain ?? ''}${options?.path}?${encodeURIComponent(name)}`, [
					w,
					line,
					path
				]);
			else last.set(`${options?.domain ?? ''}${path}?${encodeURIComponent(name)}`, [w, line, path]);
		}
		const out = new Response(res.body, res);
		for (const [[name, value, options], line, path] of last.values()) {
			out.headers.append('set-cookie', line);
			if (bug('no_twin') ? HTML_RE.test(path) && name === '' : HTML_RE.test(path))
				out.headers.append(
					'set-cookie',
					this.#cookies.serialize(name, value, {
						...options,
						path: path.replace(HTML_RE, HTML_DATA_SUFFIX)
					})
				);
		}
		return out;
	}
}

/** Says, in dev, that a new visitor id could not be stored in its cookie (the answer that would
 *  carry it had left): the id still serves this render. */
export function visitor_not_saved(cookie: string, cause: unknown): void {
	if (RULES) {
		warn('visitor_not_saved', { cookie }, cause);
	}
}
