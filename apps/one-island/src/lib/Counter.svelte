<script lang="ts">
	let { name }: { name: string } = $props();
	let count = $state(0);
</script>

<div class="island" data-counter={name}>
	<strong>{name}</strong>:
	<button onclick={() => (count += 1)}>count is {count}</button>
</div>
