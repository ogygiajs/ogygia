<script lang="ts">
	let { data, form } = $props();
</script>

{#if data.promo.variant === 'strip'}
	<p class="strip">Spring sale: everything ships free.</p>
{/if}

{#if data.hero.variant === 'bold'}
	<h1>START NOW.</h1>
{:else}
	<h1>Start when you are ready</h1>
{/if}

<dl>
	<dt>hero</dt>
	<dd data-member="hero" data-variant={data.hero.variant} data-by={data.hero.by}>
		{data.hero.variant} ({data.hero.by})
	</dd>
	<dt>promo-strip</dt>
	<dd data-member="promo" data-variant={data.promo.variant} data-by={data.promo.by}>
		{data.promo.variant} ({data.promo.by})
	</dd>
</dl>

<form method="POST" action="?/signup">
	<button>Sign up</button>
</form>
{#if form?.signedUp}<p data-signed-up>Thanks for signing up.</p>{/if}
