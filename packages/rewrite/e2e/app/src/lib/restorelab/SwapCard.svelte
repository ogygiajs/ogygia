<script lang="ts">
	// THE RESTORE LAB's handoff island: a `<demo-swap>` in the document that ogygia restores (a host
	// outside an island is the server's, left for its own runtime on a first load).
	let n = $state(0);
</script>

<demo-swap data-swap="doc">doc</demo-swap>
<button data-swap-count onclick={() => n++}>swap count {n}</button>
