<script lang="ts">
	import PortableBar from '$lib/PortableBar.svelte' with { wake: 'load' };
	import SaveButton from '$lib/SaveButton.svelte' with { wake: 'load' };
</script>

<nav><a href="/">Home</a></nav>
<h1 data-static>A callback inside a live snippet</h1>

<PortableBar>
	{#snippet actions()}
		<SaveButton onSave={() => window.dispatchEvent(new Event('saved'))} />
	{/snippet}
</PortableBar>
