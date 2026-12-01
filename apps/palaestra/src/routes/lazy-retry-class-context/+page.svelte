<script lang="ts">
	// A CLASS IN THE PAGE'S CONTEXT WHOSE MODULE FAILS TO DOWNLOAD (e2e/lazy-chunk-retry.spec.ts,
	// #2289): the page sets a transportable class as context, and the island reads it with
	// getContext, never as a prop, so its wake loads the class's module before it decodes the context.
	import { setContext } from 'ogygia';
	import StampFromAbove from '$lib/StampFromAbove.svelte' with { wake: 'load' };
	import { RetryStamp } from '$lib/retry-stamp.svelte.ts';

	setContext('retry-stamp', new RetryStamp('context'));
</script>

<h1 data-static-shell>A class in context whose module fails</h1>

<StampFromAbove from="context" label="context" />
