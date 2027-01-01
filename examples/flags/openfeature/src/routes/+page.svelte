<script lang="ts">
	let { data } = $props();
</script>

{#if data.maintenance.on}
	<p data-maintenance>We are down for maintenance.</p>
{/if}

<h1 data-banner={data.bannerCopy.variant} data-by={data.bannerCopy.by}>
	{data.bannerCopy.variant === 'long'
		? 'Everything you need, delivered tomorrow'
		: 'Delivered tomorrow'}
</h1>

<p data-search={data.search.variant} data-by={data.search.by}>Search: {data.search.variant}</p>
<p data-checkout-v2={data.checkoutV2.on} data-by={data.checkoutV2.by}>
	Checkout: {data.checkoutV2.on ? 'new' : 'current'}
</p>
<p data-maintenance-by={data.maintenance.by}></p>
