import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { machine } from '@ogygia/machine';
import { request_scope } from '@ogygia/core/internal/server';

type CookieOptions = Parameters<Cookies['set']>[2];
type Written = readonly [name: string, value: string, options: CookieOptions];

const CARRY = machine<{ recording: {}; sent: {} }>()({
	name: 'router cookie carry',
	initial: 'recording',
	steps: { recording: ['sent'], sent: [] }
});

const carries = new WeakMap<Cookies, CookieCarry>();

/**
 * The cookies a request sets, for an answer built outside Kit's `resolve`. Kit adds them to the
 * answers `resolve` builds (and to its own thrown redirects); a table served from the hook answers
 * without `resolve`, so its answer gets them from here: each cookie once, its last write winning,
 * as Kit sends them. One carry per request, shared by every table on the hook, so the table that
 * answers carries what the tables before it set too. When Kit answers instead, Kit sends them.
 */
export class CookieCarry {
	readonly #cookies: Cookies;
	readonly #written = new Map<string, Written>();
	readonly #m: ReturnType<typeof CARRY.create>;

	private constructor(event: RequestEvent) {
		const cookies = event.cookies;
		this.#cookies = cookies;
		this.#m = CARRY.create();
		const set = cookies.set;
		const record: Cookies['set'] = (name, value, options) => {
			set.call(cookies, name, value, options);
			this.#written.set(`${options.domain ?? ''}${options.path}?${name}`, [name, value, options]);
		};
		cookies.set = record;
		this.#m.scope.defer(() => {
			if (cookies.set === record) cookies.set = set;
		});
		request_scope(event.request).defer(() => this.#m.stop());
	}

	/** Starts recording `event`'s cookie writes, once per request; nothing off Kit (no cookies). */
	static start(event: RequestEvent | undefined): void {
		if (event?.cookies && !carries.has(event.cookies))
			carries.set(event.cookies, new CookieCarry(event));
	}

	/** `res` with every cookie the request set, when a table recorded them; as it is otherwise. Once
	 *  per request: the answer that leaves first carries them. */
	static send(event: RequestEvent, res: Response): Response {
		const carry = carries.get(event.cookies);
		return carry ? carry.#send(res) : res;
	}

	#send(res: Response): Response {
		if (!this.#m.move('recording', 'sent')) return res;
		if (this.#written.size === 0) return res;
		const out = new Response(res.body, res);
		for (const [name, value, options] of this.#written.values())
			out.headers.append('set-cookie', this.#cookies.serialize(name, value, options));
		return out;
	}
}
