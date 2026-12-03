<script lang="ts">
	let { onSave }: { onSave: () => void } = $props();
</script>

<button class="island" data-save onclick={() => onSave()}>save</button>
