<script lang="ts">
	let { open = true, read }: { open?: boolean; read: () => string } = $props();
	const text = read();
</script>

<p>{text}</p>
{#if open}<ul>
		<li>one</li>
		<li>two</li>
	</ul>{/if}
