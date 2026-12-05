<script lang="ts">
	import Hover from './Hover.svelte';
	let { read, hovered = () => {} }: { read: () => string; hovered?: () => void } = $props();
</script>

<Hover {hovered} />
<p>{read()}</p>
