<script lang="ts">
	let { open = true, read }: { open?: boolean; read: () => string } = $props();
</script>

<h2>Cart</h2>
{#if open}<ul>
		<li>one</li>
		<li>two</li>
	</ul>{/if}
<p>{read()}</p>
