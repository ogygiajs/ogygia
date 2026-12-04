<script lang="ts">
	// A hole whose tree reads `page.data`: its request looks its page up (the page-facts count lab).
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	let { n }: { n: number; ogygiaFallback?: Snippet } = $props();
	const data = page.data as { locale?: string };
</script>

<p data-pfc="locale" data-n={n}>{data.locale ?? 'no page data'}</p>
