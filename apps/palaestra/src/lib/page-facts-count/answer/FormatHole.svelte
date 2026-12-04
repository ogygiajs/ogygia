<script lang="ts">
	// A hole that imports `format` from a barrel that also re-exports a page reader it never uses.
	import { format } from './fmt/index.ts';
	let { n }: { n: number } = $props();
</script>

<p data-pfa="format">{format(n)}</p>
