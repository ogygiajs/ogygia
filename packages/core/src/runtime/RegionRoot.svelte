<!--
@component
A region's root (./hydrate-core.ts): its component inside a boundary of its own, so a throw from it
is that region's alone (./render-catcher.ts says what happens by where the region is), and Svelte
goes on with every other region's update. Its component and props are read once: a region's root
never swaps them, and a constant component is called directly, with no dynamic-component block.
-->
<script lang="ts">
	import type { Component } from 'svelte';
	import type { RenderCatcher } from './render-catcher.ts';

	let {
		body,
		props,
		catcher
	}: {
		body: Component<Record<string, unknown>>;
		props: Record<string, unknown>;
		catcher: RenderCatcher;
	} = $props();
	// svelte-ignore state_referenced_locally
	const Body = body;
	// svelte-ignore state_referenced_locally
	const given = props;
</script>

<svelte:boundary onerror={catcher.failed}><Body {...given} /></svelte:boundary>
