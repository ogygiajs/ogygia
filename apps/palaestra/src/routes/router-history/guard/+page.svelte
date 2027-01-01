<script lang="ts">
	import PopGuard from '$lib/PopGuard.svelte' with { wake: 'load' };
</script>

<svelte:head>
	<title>router history guarded A</title>
</svelte:head>

<h1 data-guard-a>Guarded A</h1>
<p><a href="/router-history/guard/b" data-to-guard-b>to B</a></p>
<PopGuard />
