/**
 * `OgygiaError` and `warn` for the runtime's lazy chunks (the hydrate core, the router's navigation)
 * and what only they import. A lazy chunk never imports a boot module — one both import is split
 * into a chunk of its own — so these are the boot's own (./core.ts), reached through the link the
 * boot handed the chunk (../runtime/lazy-link.ts); where no boot linked them (the server's render of the same module, a test), the copy the server's
 * handle publishes (./island.ts), else the code's link alone. Same calls:
 * `throw new OgygiaError(code, args)`, `warn(code, args, ...rest)`.
 */
import { boot_link_or_null, code_line } from '../runtime/lazy-link.ts';
import { L_OGYGIA_ERROR, L_WARN } from '../runtime/boot-link-index.ts';
import type { OgygiaError as CoreError, warn as core_warn } from './core.ts';

type Own = { OgygiaError: typeof CoreError; warn: typeof core_warn };
const published = (): Own | undefined =>
	(globalThis as unknown as Record<symbol, Own | undefined>)[Symbol.for('ogygia.messages')];

export const OgygiaError: typeof CoreError = function (code: string, a?: unknown) {
	const E = boot_link_or_null()?.[L_OGYGIA_ERROR] ?? published()?.OgygiaError;
	return E
		? new (E as unknown as new (code: string, a?: unknown) => Error)(code, a)
		: Object.assign(new Error(code_line(code, a)), { code });
} as unknown as typeof CoreError;

export const warn: typeof core_warn = ((code: string, ...rest: unknown[]) => {
	const w = boot_link_or_null()?.[L_WARN] ?? published()?.warn;
	if (w) (w as (code: string, ...rest: unknown[]) => void)(code, ...rest);
	else {
		const first = rest[0];
		const proto = first && typeof first === 'object' ? Object.getPrototypeOf(first) : undefined;
		console.warn(code_line(code, proto === Object.prototype || proto === null ? first : undefined));
	}
}) as typeof core_warn;
