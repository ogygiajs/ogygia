<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import type { RetryStamp } from './retry-stamp.svelte.ts';

	let { label }: { label: string } = $props();
	let read = $state('not yet');

	onMount(() => {
		read = (page.data as { stamp?: RetryStamp }).stamp?.stamp_text() ?? 'no stamp';
	});
</script>

<div class="island" data-stamp-counter={label}>
	<strong>{label}</strong>: <button>read on mount: {read}</button>
</div>
