<!--
@component
A woken region's root (./hydrate-core.ts): its component inside a boundary of its own, so a render
that throws once the region woke fails that region alone, and Svelte goes on with every other
region's update. While the region hydrates, `catcher.failed` is `null`: a throw then fails the
hydrate itself, as it always has.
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
