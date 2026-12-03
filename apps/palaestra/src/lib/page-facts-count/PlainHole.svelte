<script lang="ts">
	// A hole that reads no page data: its props only (the page-facts count lab).
	let { label }: { label: string } = $props();
</script>

<p data-pfc="plain">{label}</p>
