<script lang="ts">
	import DeadClickButton from './DeadClickButton.svelte';
	import ThrowsAsItHydrates from './ThrowsAsItHydrates.svelte';
</script>

<DeadClickButton /><input id="typed" /><input id="ticked" type="checkbox" /><select id="chosen"
	><option>a</option><option>b</option></select
><input id="file" type="file" /><textarea id="written"></textarea><input
	id="mixed"
	type="checkbox"
/><ThrowsAsItHydrates />
