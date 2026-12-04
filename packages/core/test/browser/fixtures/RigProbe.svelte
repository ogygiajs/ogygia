<script lang="ts">
	import { onMount } from 'svelte';
	import { rig_called } from './rig-hooks.ts';

	let renders = $state(0);
	const unmounted = rig_called('mount', () => void renders++);
	$effect.pre(() => unmounted);
	onMount(() => void rig_called('effects'));

	function rendered(n: number): number {
		if (n > 0) rig_called('render');
		return n;
	}
</script>

<p data-rig data-renders={rendered(renders)}>rig</p>
