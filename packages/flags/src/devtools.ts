/**
 * `@ogygia/flags/devtools`: the devtools Flags panel's server half (§17.2), loaded by
 * `@ogygia/devtools` in dev only. It reads the same trails as `explain`; it adds no decision path.
 *
 * @packageDocumentation
 */
import { instance_of } from './instance.ts';
import type { Explained, Flags } from './types.ts';

/** What the panel shows for one request. */
export interface FlagsPanel {
	readonly instance: string;
	/** Every decision of the request's chain, with its trail. */
	readonly decisions: readonly Explained[];
	/** The `og-a` entries as the chain read them. */
	readonly stored: readonly {
		readonly name: string;
		readonly variant: string;
		readonly revision: number;
	}[];
}

/** The panel's data for `event`'s chain, or null when the chain read nothing of `flags`. */
export function flagsPanel(
	flags: Flags<Record<string, unknown>, string>,
	event: { request: Request }
): FlagsPanel | null {
	const inst = instance_of(flags);
	const s = inst.session_if(event.request);
	if (!s) return null;
	const decisions = [...s.decided.values()].map((d) =>
		Object.freeze({ ...d, trail: s.trails.get(d.name) ?? [] })
	);
	const jar = s.jar_if_open();
	const stored = jar
		? [...jar.entries().values()].map((e) => ({
				name: e.name,
				variant: e.variant,
				revision: e.revision
			}))
		: [];
	return Object.freeze({ instance: inst.id, decisions, stored });
}
