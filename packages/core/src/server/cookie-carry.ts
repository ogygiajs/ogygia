import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { machine } from '@ogygia/machine';
import { OgygiaError, warn } from '../messages/server.ts';
import { request_scope } from '../plugin/request-scope.ts';

const DEV_CHECKS =
	import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);

const CARRY = machine<{ recording: {}; sent: {} }>()({
	name: 'cookie carry',
	initial: 'recording',
	steps: { recording: ['sent'], sent: [] }
});

type Written = readonly [name: string, value: string, options: Parameters<Cookies['set']>[2]];

const carries = new WeakMap<Cookies, CookieCarry>();
const PATH_RE = /;\s*Path=([^;]*)/i;

function header_cookies(request: Request): Map<string, string> {
	const out = new Map<string, string>();
	for (const pair of (request.headers.get('cookie') ?? '').split(';')) {
		const at = pair.indexOf('=');
		if (at === -1) continue;
		const name = pair.slice(0, at).trim();
		const raw = pair.slice(at + 1).trim();
		if (out.has(name)) continue;
		try {
			out.set(name, decodeURIComponent(raw));
			// oxlint-disable-next-line ogygia/no-silent-failures -- a value that is not URI-encoded is read as it came, as Kit reads it
		} catch {
			out.set(name, raw);
		}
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

/**
 * The cookies a request sets, for an answer built outside Kit's `resolve`. Kit adds them to the
 * answers `resolve` builds (and to its own thrown redirects); a plugin that answers from the hook
 * without `resolve` (a route table from `@ogygia/router`) sends them from here, with `send`. The
 * handle starts it as the request comes in, so it holds every cookie set from then on: each once,
 * keyed as Kit keys it (domain, resolved path, encoded name), its last write winning. When
 * `resolve` answers instead, Kit sends them. A write after the answer left is refused with
 * `cookie_after_answer`, as Kit refuses one after its response.
 */
export class CookieCarry {
	readonly #cookies: Cookies;
	readonly #request: Request;
	readonly #written: Written[] = [];
	readonly #m = CARRY.create();
	readonly #set: Cookies['set'];

	private constructor(event: RequestEvent) {
		const cookies = event.cookies;
		this.#cookies = cookies;
		this.#request = event.request;
		const set = cookies.set;
		this.#set = set;
		this.#hold((name, value, options) => {
			set.call(cookies, name, value, options);
			this.#written.push([name, value, options]);
		});
		request_scope(event.request).defer(() => this.#m.stop());
	}

	/** Puts `own` in place of the cookies' `set` for this visit of the carry, and Kit's own back as
	 *  the visit ends, unless something else replaced `own` meanwhile (Kit's after-response guard). */
	#hold(own: Cookies['set']): void {
		const cookies = this.#cookies;
		cookies.set = own;
		this.#m.scope.defer(() => {
			if (cookies.set === own) cookies.set = this.#set;
		});
	}

	/** Starts recording `event`'s cookie writes, once per request; nothing off Kit (no cookies). */
	static start(event: RequestEvent | undefined): void {
		if (event?.cookies && !carries.has(event.cookies))
			carries.set(event.cookies, new CookieCarry(event));
	}

	/** `res` with every cookie the request set, when a carry recorded them; as it is otherwise. Once
	 *  per request: the answer that leaves first carries them, and a cookie set after it is refused. */
	static send(event: RequestEvent, res: Response): Response {
		const carry = carries.get(event.cookies);
		return carry ? carry.#send(res) : res;
	}

	#send(res: Response): Response {
		if (!this.#m.move('recording', 'sent')) return res;
		this.#hold((name) => {
			throw new OgygiaError('cookie_after_answer', { name });
		});
		if (DEV_CHECKS) {
			const early = set_before(
				this.#request,
				this.#cookies,
				new Set(this.#written.map(([name]) => name))
			);
			if (early.length) warn('cookie_set_before_handle', { names: early.join(', ') });
		}
		if (this.#written.length === 0) return res;
		const lines = new Map<string, string>();
		for (const [name, value, options] of this.#written) {
			const line = this.#cookies.serialize(name, value, options);
			const path = PATH_RE.exec(line)?.[1] ?? '/';
			lines.set(`${options.domain ?? ''}${path}?${encodeURIComponent(name)}`, line);
		}
		const out = new Response(res.body, res);
		for (const line of lines.values()) out.headers.append('set-cookie', line);
		return out;
	}
}
