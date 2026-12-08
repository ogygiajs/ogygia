<script lang="ts">
	import Shell from '$lib/Shell.svelte' with { wake: 'load' };
	import ChildHead from '$lib/ChildHead.svelte';

	const show = true;
</script>

<svelte:head>
	<title>Head children page</title>
</svelte:head>

<Shell>
	{#snippet top()}
		{#if show}<ChildHead />{/if}
		<button data-child-btn onclick={(e) => (e.currentTarget.dataset.clicked = '1')}>press</button>
	{/snippet}
</Shell>
