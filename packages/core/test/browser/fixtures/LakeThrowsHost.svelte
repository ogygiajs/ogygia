<script lang="ts">
	import Region from '../../../src/Region.svelte';
	import ThrowsAsItHydrates from './ThrowsAsItHydrates.svelte';
</script>

<div data-host>
	<x-shadow-host></x-shadow-host>
	<x-own-shadow></x-own-shadow>
	<Region __og={{ mode: 'lake', entry: 'lake-throws' }}><b data-frozen>frozen</b></Region>
	<ThrowsAsItHydrates />
</div>
