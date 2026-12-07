<script lang="ts">
	import Holder from '$lib/component-prop/Holder.svelte' with { wake: 'load' };
	import Card from '$lib/component-prop/Card.svelte';
</script>

<h1 data-static>A component handed to an island as a prop</h1>
<Holder as={Card} />
