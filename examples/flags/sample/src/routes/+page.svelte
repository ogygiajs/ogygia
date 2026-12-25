<script lang="ts">
	import Promo from '$lib/Promo.svelte' with { render: 'deferred' };

	let { data } = $props();
</script>

<nav>
	<a href="/shop">Shop</a>
	{#if data.newNav}<a href="/beta" data-nav="new">Try the new navigation</a>{/if}
</nav>

{#if data.hero === 'bold'}
	<h1 data-hero="bold">EVERYTHING. TODAY.</h1>
{:else}
	<h1 data-hero="control">Everything you need</h1>
{/if}

<Promo />
