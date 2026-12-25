<script lang="ts">
	let { data, form } = $props();
</script>

{#if data.maintenance}
	<p data-maintenance>Checkout is paused for maintenance.</p>
{/if}

<h1>
	Your cart {#if data.pro}<span data-pro>PRO</span>{/if}
</h1>

<form method="POST" action="?/buy">
	<button data-cta={data.cta} data-by={data.ctaBy} disabled={data.maintenance}>
		{data.cta === 'order' ? 'Place order' : 'Buy now'}
	</button>
</form>
{#if form?.bought}<p data-bought>Thank you.</p>{/if}
