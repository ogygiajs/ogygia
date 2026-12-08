<script lang="ts">
	let n = $state(0);
</script>

<button class="code-sheet-probe" data-code-sheet-btn onclick={() => n++}>probe {n}</button>

<style>
	.code-sheet-probe {
		display: inline-block;
		padding: 12px 18px;
		margin: 8px 0;
		border: 2px solid rgb(10, 120, 90);
		border-radius: 6px;
		background: linear-gradient(180deg, rgb(240, 250, 246), rgb(220, 240, 232));
		color: rgb(10, 120, 90);
		font:
			600 15px/1.4 system-ui,
			sans-serif;
		letter-spacing: 0.02em;
		box-shadow:
			0 1px 2px rgba(0, 0, 0, 0.12),
			0 4px 12px rgba(10, 120, 90, 0.18);
		transition:
			transform 120ms ease,
			box-shadow 120ms ease;
		cursor: pointer;
	}
	.code-sheet-probe:hover {
		transform: translateY(-1px);
		box-shadow:
			0 2px 4px rgba(0, 0, 0, 0.14),
			0 8px 18px rgba(10, 120, 90, 0.22);
	}
</style>
