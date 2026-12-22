import type { SharedState } from '@ogygia/federation/shared';
import type { Declarer, Flag } from '@ogygia/flags';

export declare const cart: SharedState<{ items: string[] }>;

export declare const csrFlags: <I extends string>(
	d: Declarer<Record<string, unknown>, I>
) => { readonly csr: Flag<'static' | 'hydrated', never, true, I> };
