<script lang="ts">
	import { getContext } from 'svelte';
	import type { Writable } from 'svelte/store';

	const cart = getContext<Writable<number>>('cart');
</script>

<span class="island" data-cart-reader>cart={$cart}</span>
