/**
 * The built-in adapters (§6.1): `overrides()`, `carried()` and `stored()`. All local; `overrides`
 * and `carried` run first whatever their position (§5.3).
 *
 * @internal
 *
 * @packageDocumentation
 */
import type { RequestEvent } from '@sveltejs/kit';
import { overrides_adapter, overrides_config } from './overrides.ts';
import { session_of_io } from './session.ts';
import { BUILTIN, stored_adapter, stored_config } from './stored.ts';
import type { Adapter, Answers, Query } from './types.ts';

/** `?og-exp=hero:bold,cms:a1:v2` (split on the last `:`) and, with `as: true`, `?og-as=…` (§16.1).
 *  With `cookie` (default 'og-exp'), an allowed request also gets a signed, HttpOnly, 1-hour cookie,
 *  so holes, remote calls, data requests and ESI includes see it; `?og-exp=` clears it. The cookie
 *  is a `bypass` cookie: an edge never serves its holder from cache. `cookie: false` needs no secret. */
export function overrides(
	opts:
		| {
				allow?: (event: RequestEvent) => boolean;
				param?: string;
				cookie?: string;
				as?: boolean;
				secret: string | readonly (string | undefined)[];
		  }
		| { allow?: (event: RequestEvent) => boolean; param?: string; cookie: false; as?: false }
): Adapter {
	return overrides_adapter(overrides_config(opts), (io) => session_of_io(io)?.forcing());
}

/** Answers from the verified hop's `vary` (§14). Carried decisions are counted by the root. */
export function carried(): Adapter {
	const a = {
		name: 'carried',
		[BUILTIN]: 'carried' as const,
		decide: {
			local: true as const,
			run(queries: readonly Query[], _ctx: unknown, io: object): Answers {
				const s = session_of_io(io);
				const out: Record<string, string> = {};
				if (!s) return out;
				const vary = s.carried();
				for (const q of queries) {
					const v = vary[`${s.inst.prefix}${q.name}`];
					if (typeof v === 'string') out[q.name] = v;
				}
				return out;
			}
		}
	};
	return a as unknown as Adapter;
}

/** Sticky assignments kept by record, in one signed cookie (`og-a`, §9.2). */
export function stored(opts: {
	cookie?: string;
	secret: string | readonly (string | undefined)[];
	maxAge?: number;
	maxEntries?: number;
	maxBytes?: number;
	idleWeeks?: number;
}): Adapter {
	return stored_adapter(stored_config(opts), (io) => session_of_io(io)?.jar());
}
