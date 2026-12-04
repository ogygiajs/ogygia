<script lang="ts">
	// A hole that reads `page.data.locale` through the barrel's reader: its request looks its page up.
	import type { Snippet } from 'svelte';
	import { localeOf } from './fmt/index.ts';
	let { ogygiaFallback }: { ogygiaFallback?: Snippet } = $props();
</script>

<p data-pfa="locale">{localeOf()}</p>
