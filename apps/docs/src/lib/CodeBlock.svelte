<script lang="ts">
	import '$lib/styles/code-block.css';

	let {
		html,
		class: className = 'code-only'
	}: {
		html: string;
		class?: string;
	} = $props();
</script>

<div class={className}>
	{@html html}
</div>
