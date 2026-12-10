<script lang="ts">
	import { Button } from 'bits-ui';
	// The Releases page's one island: expand all and collapse all over the version cards.
	function set(open: boolean) {
		for (const d of document.querySelectorAll<HTMLDetailsElement>('details[data-release-version]'))
			d.open = open;
	}
	function shown(node: HTMLElement) {
		node.hidden = false;
	}
</script>

<span class="expand" hidden {@attach shown}>
	<Button.Root class="btn btn--ghost btn--sm" onclick={() => set(true)}>Expand all</Button.Root>
	<Button.Root class="btn btn--ghost btn--sm" onclick={() => set(false)}>Collapse all</Button.Root>
</span>

<style>
	.expand {
		display: inline-flex;
		gap: 0.5rem;
		margin-left: auto;
	}
	/* (an author `display` beats the browser's own `[hidden]` rule: without JavaScript, stay hidden) */
	.expand[hidden] {
		display: none;
	}
</style>
