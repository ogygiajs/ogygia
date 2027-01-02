<script lang="ts">
	// A homepage showcase tile: a highlighted code sample beside its live demo. The demo is passed
	// as a snippet so the island tag lives at the page's top level (marked imports can't take host
	// children) while this plain component just lays it out. Reuses the demo-block styling.
	import type { Snippet } from 'svelte';
	import { Region, type RegionValue } from 'ogygia';
	import '$lib/styles/demo-block.css';
	import '$lib/styles/widget.css';

	let {
		title,
		tag = '',
		marker = 'live island',
		offMarker = 'static · 0 KB JS',
		code,
		demo,
		frozen,
		stack = false
	}: {
		title: string;
		tag?: string;
		marker?: string;
		offMarker?: string;
		code: RegionValue;
		demo: Snippet;
		/** Optional server-rendered (no-JS) view. When present, a JS switch appears. */
		frozen?: Snippet;
		stack?: boolean;
	} = $props();
</script>

<figure class="demo-block">
	<figcaption class="demo-header">
		<span class="demo-title">{title}</span>
		{#if tag}<code class="showcase-tag">{tag}</code>{/if}
		{#if frozen}
			<label class="js-switch">
				<input type="checkbox" role="switch" checked aria-label="JavaScript for this demo" />
				<span class="js-switch-name" aria-hidden="true">js</span>
				<span class="js-switch-on" aria-hidden="true">on</span>
				<span class="js-switch-off" aria-hidden="true">off</span>
			</label>
		{/if}
	</figcaption>
	<div class={['demo-body', { 'demo-body--stack': stack }]}>
		<div class="demo-code">
			<Region of={code} />
		</div>
		<div class="demo-preview">
			<span class="preview-marker"
				><i></i><span class="marker-on">{marker}</span>{#if frozen}<span class="marker-off"
						>{offMarker}</span
					>{/if}</span
			>
			<div class="preview-stage">
				{#if frozen}
					<div class="preview-live">
						{@render demo()}
					</div>
					<div class="preview-static">
						{@render frozen()}
					</div>
				{:else}
					{@render demo()}
				{/if}
			</div>
		</div>
	</div>
</figure>

<style>
	.showcase-tag {
		font: 500 0.75rem/1 var(--font-mono);
		color: var(--accent);
		background: color-mix(in srgb, var(--accent-deep) 22%, transparent);
		padding: 0.3rem 0.5rem;
	}
</style>
