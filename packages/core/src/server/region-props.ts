/**
 * Encode region capability props (devalue → b64url) with the same size bound the handle enforces.
 * No virtual imports — safe to unit-test and share between mint paths.
 */
import { devalue_text } from './devalue-text.ts';
import { B64Url } from './payload.ts';
import { MAX_REGION_PROPS_LEN } from './endpoint.ts';
import { REF_WIRE_KEY, placed, ref_reducer } from '../ref.ts';
// PULL-registration inside the function below (idempotent; no import-time side effects).
import { register_wire_kind } from '../live-transport.ts';
import { register_store_kind } from '../store-transport.ts';
import { register_snippet_kind } from '../region-snippet.ts';
import { register_fn_kind } from '../fn-transport.ts';
import { register_derived_kind } from '../store-transport.ts';
import { is_refusal, place_refusal } from '../callback-refused.ts';

/** Ensure the island-prop kinds are registered (called per encode; Map.has-cheap). */
export function ensure_prop_kinds(): void {
	register_wire_kind();
	register_store_kind();
	register_snippet_kind();
	register_fn_kind();
	register_derived_kind();
}

/** Island props carry classes, stores, snippets, og.$ fns and resumable deriveds. */
const PROP_FAMILIES: ReadonlySet<string> = new Set(['wire', 'store', 'snippet', 'fn', 'derived']);

/**
 * @returns b64url payload, or null when props cannot cross the wire (non-devalue or oversized). A
 * callback or a store's method is refused, naming the region `entry` and its prop.
 */
export function encode_region_props(props: Record<string, unknown>, entry = ''): string | null {
	ensure_prop_kinds();
	let payload: string;
	try {
		// (the endpoint decodes fresh, never by id: the ids' place is enough, and the address stays the
		// same from one render to the next — ref.ts `placed`)
		payload = B64Url.encode(
			placed(devalue_text(props, { [REF_WIRE_KEY]: ref_reducer(PROP_FAMILIES) }))
		);
		// oxlint-disable-next-line ogygia/no-silent-failures -- make_region_endpoint says live_props_not_serializable
	} catch (e) {
		if (is_refusal(e)) throw region_refusal(e, props, entry);
		return null;
	}
	if (payload.length > MAX_REGION_PROPS_LEN) return null;
	return payload;
}

/** A refusal of one of a region's props, placed at the region `entry` and the prop. */
export function region_refusal(e: unknown, props: Record<string, unknown>, entry: string): unknown {
	return place_refusal(
		e,
		props,
		entry ? `region ${entry}` : 'a region',
		(k) => `prop \`${k}\``,
		(v) => devalue_text({ v }, { [REF_WIRE_KEY]: ref_reducer(PROP_FAMILIES) }),
		'region'
	);
}
