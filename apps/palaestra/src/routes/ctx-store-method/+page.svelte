<script lang="ts">
	import { getContext } from 'svelte';
	import type { Writable } from 'svelte/store';
	import PageDataReader from '$lib/PageDataReader.svelte' with { wake: 'load' };
	import SetCtxThemeReader from '$lib/SetCtxThemeReader.svelte' with { wake: 'load' };

	const cart = getContext<Writable<number>>('cart');
</script>

<h1 data-static-shell>A store with a method of its own in setContext</h1>
<p data-server-cart={$cart}>server cart: {$cart}</p>
<SetCtxThemeReader />
<PageDataReader />
<p data-page-end>end of page</p>
