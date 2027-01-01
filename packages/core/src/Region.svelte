<!--
@component
A region: one place on a page whose HTML the server renders and whose code, if any, wakes on its own
schedule. `<Region of={value} />` renders a held region value from `region()`, or a promise of one (a
remote call); `placeholder` shows while it is not ready yet. Placed regions (`wake`, `render`,
`'none'` on an import) render through it too, through the props the compiler writes.
-->
<script lang="ts" module>
	import type { RegionSettings } from './region-plan.ts';
	import { SnippetRender } from './snippet-render.ts';

	export type { RegionSettings };

	const NO_SETTINGS: RegionSettings = {};

	SnippetRender.install();
</script>

<script lang="ts">
	import { untrack, type Snippet } from 'svelte';
	import { BROWSER } from 'esm-env';
	import { stringify } from 'devalue';
	import { props_sidecar } from './server/props-wire.ts';
	import { record_server_event } from './events/server-registry.ts';
	import type { DeferredRegion, DualRegion, InlineRegion, RegionValue } from './region.ts';
	import { location_of } from './region-parts/locate.ts';
	import { region_needs } from '#region-server';
	import { RegionPlan } from './region-parts/plan.svelte.ts';
	import { IslandWire } from './region-parts/island-wire.svelte.ts';
	import { IslandGraph } from './region-parts/island-graph.svelte.ts';
	import { HoleFacts } from './region-parts/hole-facts.svelte.ts';
	import { RegionHead } from './region-parts/head.svelte.ts';
	import { PageSeedAsk } from './region-parts/seed-ask.ts';
	import { LiveValue } from './region-parts/live-value.svelte.ts';
	import LateIsland from './LateIsland.svelte';
	import PromiseRegion from './PromiseRegion.svelte';
	import HoleRegion from './HoleRegion.svelte';
	import LakeRegion from './LakeRegion.svelte';
	import { HAS_FRAMES, HAS_LAKES, HAS_LIVE } from 'ogygia:region';

	const DEVTOOLS = typeof __OGYGIA_DEVTOOLS__ !== 'undefined' ? __OGYGIA_DEVTOOLS__ : false;

	/** A region's props: `of` and its waiting UI for a held region; `__og` and the `__props` it renders, from the compiler, for a placed one. */
	interface Props {
		/** The region to render: a value from `region()`, or a promise of one (a remote call). */
		of?: RegionValue | Promise<RegionValue>;
		/** What shows while a promise `of` is in flight, and while a live region's HTML is still on its way. */
		placeholder?: Snippet;
		/** The rendered component's children; where there is no `placeholder`, the waiting UI. */
		children?: Snippet;
		__og?: RegionSettings;
		__props?: Record<string, unknown>;
		ogygiaFallback?: Snippet;
	}

	let { of, placeholder, children, __og = NO_SETTINGS, __props, ogygiaFallback }: Props = $props();

	const rp: RegionPlan = new RegionPlan(
		untrack(() => __og),
		() => of,
		() => __og.baked ?? false,
		untrack(() => !!placeholder || !!children),
		(): string => island!.wake.on
	);
	const plan = rp.plan;
	const island: IslandWire | null =
		plan.family === 'island'
			? new IslandWire(
					rp,
					() => __props,
					() => children
				)
			: null;
	if (!BROWSER) untrack(() => new PageSeedAsk(rp, island).record());
	island?.record();
	const graph = !BROWSER && island ? new IslandGraph(rp, island) : null;
	const hole = HAS_FRAMES && plan.family === 'hole' ? new HoleFacts(rp, () => __props) : null;
	const head = BROWSER ? null : new RegionHead(rp, { island, graph, hole });

	const live = HAS_LIVE && !rp.placed ? new LiveValue(rp) : null;
	const baked = live?.baked;

	const stringify_devalue = stringify;
	function identity(f: DeferredRegion) {
		try {
			return `${f.id}\0${stringify_devalue(f.props)}`;
		} catch {
			return f.id;
		}
	}
	const held_in_arm = $derived(rp.resolved as InlineRegion | DualRegion);
	const deferred_in_arm = $derived(rp.resolved as DeferredRegion);
	const held_props_script = $derived.by(() => {
		const f = rp.resolved;
		if (!f || f.kind !== 'deferred' || !f.hydrate || !f.url) return '';
		return props_sidecar('', { text: stringify_devalue(f.props), json: false });
	});
	if (DEVTOOLS && plan.devtools !== 'none') {
		untrack(() => {
			try {
				if (plan.devtools === 'island') island?.record_devtools();
				else if (plan.devtools === 'hole') hole?.record_devtools();
				else
					record_server_event({
						domain: 'server',
						name: 'server.region.rendered',
						fp: '',
						mode: 'lake',
						entry: rp.settings.entry || undefined
					});
				// oxlint-disable-next-line ogygia/no-silent-failures -- a devtools emit never breaks a render; the event is left out of the timeline
			} catch {}
		});
	}
</script>

<svelte:head>{@html head?.html ?? ''}</svelte:head>
{#if island}
	{#if plan.inline}{#if island.component}<island.component {...island.props_ready}
				>{@render children?.()}</island.component
			>{:else if island.late_load}<LateIsland
				load={island.late_load}
				props={island.props_ready!}
				{children}
			/>{/if}{:else if island.skipped_fp}<ogygia-region
			style="display:contents"
			entry={island.module_url}
			wake={island.wake.on}
			margin={island.wake.margin || undefined}
			data-ogygia-keep={rp.settings.keep || undefined}
			data-og-fp={island.skipped_fp}
			data-og-skipped
			src={island.src || undefined}
			needs={island.needs}
		></ogygia-region>{@html island.props_inline}{:else}<ogygia-region
			style="display:contents"
			entry={island.module_url}
			wake={island.wake.on}
			margin={island.wake.margin || undefined}
			data-ogygia-keep={rp.settings.keep || undefined}
			data-og-fp={island.fp || undefined}
			src={island.src || undefined}
			needs={island.needs}><island.component {...island.props_body} /></ogygia-region
		><!-- svelte-ignore hydration_html_changed -->{@html island.props_inline}{/if}
{:else if HAS_FRAMES && hole}
	<HoleRegion {rp} {hole} props={__props} fallback={ogygiaFallback} />
{:else if HAS_LAKES && plan.family === 'lake'}
	<LakeRegion {rp} props={__props} {children} />
{:else if rp.arm === 'inline'}
	<held_in_arm.component {...held_in_arm.props}
		>{#if children}{@render children()}{/if}</held_in_arm.component
	>
{:else if rp.arm === 'dual'}
	<held_in_arm.component {...held_in_arm.props}
		>{#if children}{@render children()}{/if}</held_in_arm.component
	>
{:else if HAS_LIVE && live && (rp.arm === 'live' || rp.arm === 'live-baked')}
	{#if rp.arm === 'live-baked'}{@render baked!()}{:else}<ogygia-region
			style="display:contents"
			live
			{@attach live.attach}
			>{#if placeholder}{@render placeholder()}{:else if children}{@render children()}{/if}</ogygia-region
		>{/if}
{:else if HAS_FRAMES && rp.arm === 'deferred'}
	{#key identity(deferred_in_arm)}
		<ogygia-region
			style="display:contents"
			entry={deferred_in_arm.module || ''}
			render="defer"
			when="load"
			wake={deferred_in_arm.hydrate || undefined}
			hydrate-margin={deferred_in_arm.hydrateMargin || undefined}
			endpoint={deferred_in_arm.url}
			src={location_of(deferred_in_arm.module || '') || undefined}
			needs={deferred_in_arm.hydrate && deferred_in_arm.module && !plan.csr
				? region_needs(deferred_in_arm.module)
				: undefined}
			>{#if placeholder}{@render placeholder()}{:else if children}{@render children()}{/if}</ogygia-region
		><!-- svelte-ignore hydration_html_changed -->{@html held_props_script}
	{/key}
{:else if HAS_LIVE && rp.arm === 'promise'}
	<PromiseRegion of={of as Promise<RegionValue>} {placeholder} {children} />
{:else if rp.unbuilt}
	{#if plan.family === 'hole'}{@render ogygiaFallback?.()}{:else if plan.family !== 'lake'}{#if placeholder}{@render placeholder()}{:else if children}{@render children()}{/if}{/if}
{/if}
