<script lang="ts">
	let { hovered }: { hovered: () => void } = $props();
</script>

<div data-hover onmouseenter={() => hovered()}>hover</div>
