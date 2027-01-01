<script lang="ts">
	import { onMount } from 'svelte';
	onMount(() => {
		const w = window as unknown as { __og_mounts?: string[] };
		(w.__og_mounts ??= []).push('span');
	});
</script>

<span hidden data-testid="mounts-span"></span>
