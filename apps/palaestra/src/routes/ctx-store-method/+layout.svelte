<script lang="ts">
	import { page } from '$app/state';
	import { setContext } from 'ogygia';
	import { writable } from 'svelte/store';

	let { children } = $props();

	setContext('theme', 'dark');
	setContext('cart', Object.assign(writable(3), { reset() {} }));
	const tag = page.url.searchParams.get('tag');
	if (tag) setContext(`cart-${tag}`, Object.assign(writable(0), { reset() {} }));
</script>

{@render children()}
