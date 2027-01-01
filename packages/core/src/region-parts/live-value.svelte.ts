import type { Snippet } from 'svelte';
import { BROWSER } from 'esm-env';
import { frameAddress, written_order } from '../frame.ts';
import { escape_attr } from '../escape.ts';
import { OG_BAKED } from '../wire-markup.ts';
import { peek } from '../runtime/frame-store.ts';
import type { DeferredRegion } from '../region.ts';
import type { LiveServed } from '../runtime/live-program.ts';
import { adopt_region } from './adopt.ts';
import type { RegionPlan } from './plan.svelte.ts';

type LiveElement = Element & { applyLive?: (v: unknown) => void };

/** A held live value and the element that shows it. An unbaked one attaches to the element it
 *  renders; a baked one adopts the element the server wrote, which its snippet owns: each new value
 *  is handed to that element while the snippet lives, and none once it is gone. */
export class LiveValue {
	readonly #rp: RegionPlan;
	readonly baked: Snippet = adopt_region(
		() => (BROWSER ? ' live' : ` live ${OG_BAKED}="${escape_attr(served_mark(this.#value()))}"`),
		(renderer) => (renderer as { push(html: string): void }).push(this.#value().html ?? ''),
		(el, hydrated) => {
			// @why the server's paint records what it shows: a hydrated element shows the HTML of the value the server rendered, which the client's first render may not hold (client-only or non-deterministic input), so it reads that value from the markup the server wrote, and the store's order for it as hydration finds it (test: test/browser/live-baked-served-order.test.ts › a baked held value that is another call on the client than on the server shows the client’s value once hydrated)
			const served = hydrated ? served_paint(el) : undefined;
			// @why Svelte defers a $effect made in a branch before mount to the component, which outlives the branch (test: test/browser/region-client.test.ts › a baked live value that turns into an unbaked live one hands each value to one element only)
			$effect.pre(() => {
				$effect(() => this.#hand(el, this.#value(), served));
			});
		}
	);

	constructor(rp: RegionPlan) {
		this.#rp = rp;
	}

	#value(): DeferredRegion {
		return this.#rp.resolved as DeferredRegion;
	}

	/** Hands the region's value, as it is now, to the element that shows it. */
	attach = (node: LiveElement): void => this.#hand(node, this.#value(), undefined);

	#hand(node: LiveElement, f: DeferredRegion, served: LiveServed | undefined): void {
		node.applyLive?.({
			id: f.id,
			module: f.module,
			props: f.props,
			html: f.html,
			url: f.url,
			hydrate: f.hydrate,
			hydrateMargin: f.hydrateMargin,
			version: f.version,
			written: written_order(f),
			served
		});
	}
}

function served_mark(f: DeferredRegion): string {
	if (!f.url) return '';
	const address = frameAddress(f.url);
	return f.version === undefined ? address : `${address}#${f.version}`;
}

function served_paint(el: Element): LiveServed {
	const mark = el.getAttribute(OG_BAKED) ?? '';
	if (mark === '') return null;
	const hash = mark.lastIndexOf('#');
	const address = frameAddress(hash === -1 ? mark : mark.slice(0, hash));
	const d = hash === -1 ? undefined : Number(mark.slice(hash + 1));
	const stored = peek(address);
	return stored !== null && stored.d === d
		? { address, order: { v: stored.v, d }, from: 'store' }
		: { address, order: { v: 0, d }, from: 'own' };
}
