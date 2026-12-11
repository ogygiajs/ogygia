<script lang="ts">
	// A GUARDED BACK OR FORWARD (e2e/router-history.spec.ts, #2807): a guard on every page that
	// cancels a history step when the test says so.
	import PopGuard from '$lib/PopGuard.svelte' with { wake: 'load' };
</script>

<svelte:head>
	<title>router history guarded A</title>
</svelte:head>

<h1 data-guard-a>Guarded A</h1>
<p><a href="/router-history/guard/b" data-to-guard-b>to B</a></p>
<PopGuard />
