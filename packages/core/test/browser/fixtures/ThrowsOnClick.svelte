<script lang="ts">
	let count = $state(0);
	const read = (n: number): number => {
		if (n > 0) throw new Error('a render after the wake threw');
		return n;
	};
</script>

<p>
	<span data-testid="count">{read(count)}</span>
	<button type="button" onclick={() => count++}>add</button>
</p>
