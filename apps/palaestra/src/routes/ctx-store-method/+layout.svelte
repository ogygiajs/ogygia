<script lang="ts">
	import { setContext } from 'ogygia';
	import { writable } from 'svelte/store';

	let { children } = $props();

	setContext('theme', 'dark');
	setContext('cart', Object.assign(writable(3), { reset() {} }));
</script>

{@render children()}
