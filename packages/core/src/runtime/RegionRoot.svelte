<!--
@component
A region's root (./hydrate-core.ts): its component inside a boundary of its own, so a throw from it
is that region's alone (./render-catcher.ts says what happens by where the region is), and Svelte
goes on with every other region's update. The component is a dynamic one: Svelte hydrates it the
same way in dev and in a build (a direct call of a constant hydrates one node further in dev).
-->
<script lang="ts">
	import type { Component } from 'svelte';
	import type { RenderCatcher } from './render-catcher.ts';

	let {
		body: Body,
		props,
		catcher
	}: {
		body: Component<Record<string, unknown>>;
		props: Record<string, unknown>;
		catcher: RenderCatcher;
	} = $props();
</script>

<svelte:boundary onerror={catcher.failed}><Body {...props} /></svelte:boundary>
