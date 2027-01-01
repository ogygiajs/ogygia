<script lang="ts">
	import PopGuard from '$lib/PopGuard.svelte' with { wake: 'load' };
</script>

<svelte:head>
	<title>router history guarded B</title>
</svelte:head>

<h1 data-guard-b>Guarded B</h1>
<p><a href="/router-history/guard" data-to-guard-a>to A</a></p>
<PopGuard />
