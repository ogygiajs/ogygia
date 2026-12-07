<script lang="ts">
	let { nm, read }: { nm: string[]; read: () => string } = $props();
</script>

{#each nm as n (n)}<details id={`d${n}`}><summary>s</summary></details>
	<div id={`c${n}`} contenteditable="true"></div>{/each}
<p>{read()}</p>
