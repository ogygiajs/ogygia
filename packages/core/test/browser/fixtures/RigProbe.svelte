<script lang="ts">
	import { onMount } from 'svelte';
	import { rig_called } from './rig-hooks.ts';

	const unmounted = rig_called('mount');
	$effect.pre(() => unmounted);
	onMount(() => void rig_called('effects'));
</script>

<p data-rig>rig</p>
