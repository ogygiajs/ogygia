<script lang="ts">
	import { onMount } from 'svelte';
	import { rig_called } from './rig-hooks.ts';

	rig_called('mount');
	onMount(() => rig_called('effects'));
</script>

<p data-rig>rig</p>
