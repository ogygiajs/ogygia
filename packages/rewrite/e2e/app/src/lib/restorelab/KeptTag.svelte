<script lang="ts">
	let n = $state(0);
</script>

<demo-tag data-kept-tag>tagged</demo-tag>
<button data-kept-count onclick={() => n++}>kept {n}</button>
