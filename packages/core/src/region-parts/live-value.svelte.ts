import type { Snippet } from 'svelte';
import { BROWSER } from 'esm-env';
import { frameAddress, mark_written, written_order, type FrameOrder } from '../frame.ts';
import { judge } from '../runtime/frame-store.ts';
import { vouch_remote_answer } from '../runtime/html-sink.ts';
import { OG_BAKED } from '../wire-markup.ts';
import type { DeferredRegion } from '../region.ts';
import { adopt_region } from './adopt.ts';
import type { RegionPlan } from './plan.svelte.ts';

type LiveElement = Element & { applyLive?: (v: unknown) => void };

/** A held live value and the element that shows it. An unbaked one attaches to the element it
 *  renders; a baked one adopts the element the server wrote, which its snippet owns: each new value
 *  is handed to that element while the snippet lives, and none once it is gone. */
export class LiveValue {
	readonly #rp: RegionPlan;
	readonly baked: Snippet = adopt_region(
		() => (BROWSER ? ' live' : ` live ${OG_BAKED}`),
		(renderer) => (renderer as { push(html: string): void }).push(this.#value().html ?? ''),
		(el) => {
			// @why Svelte defers a $effect made in a branch before mount to the component, which outlives the branch (test: test/browser/region-client.test.ts › a baked live value that turns into an unbaked live one hands each value to one element only)
			$effect.pre(() => {
				$effect(() => this.attach(el));
			});
		}
	);

	/** The last value handed to an element: the next one was made since it. */
	#handed: DeferredRegion | null = null;

	constructor(rp: RegionPlan) {
		this.#rp = rp;
	}

	// @why a static held value shows what its address's store holds, so each value is judged by the store once, whatever the number of elements or attaches that show it: one no decode wrote is handed to the store with its data version, at the page's ticket if it is the region's first value and a new one if it was made since (test: test/browser/live-put-back-store.test.ts › a held value no decode wrote is judged once, so a second region showing it after the store moved past shows the store's answer)
	#order(f: DeferredRegion): FrameOrder | undefined {
		const known = written_order(f);
		if (known || !BROWSER || !f.url || f.html == null || (f.hydrate && f.module)) return known;
		const order = judge(
			frameAddress(f.url),
			vouch_remote_answer(f.html),
			f.version,
			this.#handed === null ? 'with the page' : 'since'
		);
		mark_written(f, order);
		return order;
	}

	#value(): DeferredRegion {
		return this.#rp.resolved as DeferredRegion;
	}

	/** Hands the region's value, as it is now, to the element that shows it. */
	attach = (node: LiveElement): void => {
		const f = this.#value();
		const written = node.applyLive ? this.#order(f) : undefined;
		this.#handed = f;
		node.applyLive?.({
			id: f.id,
			module: f.module,
			props: f.props,
			html: f.html,
			url: f.url,
			hydrate: f.hydrate,
			hydrateMargin: f.hydrateMargin,
			written
		});
	};
}
