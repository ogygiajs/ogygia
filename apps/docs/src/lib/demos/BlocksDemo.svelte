<script lang="ts">
	/**
	 * Live demo of the `blocks` renderer. The registry (a `.ts` module) imports the static blocks
	 * `with { region: 'raw' }`, so they ship no JS, and one block `with { wake: 'load' }`, the only
	 * chunk this page fetches. The `tree` is plain data, the same shape a CMS sends.
	 */
	import '$lib/styles/widget.css';
	import BlockTree from './blocks/BlockTree.svelte';
	import type { BlockNode } from '@ogygia/content';
	import { registry } from './blocks/registry';

	const tree: BlockNode[] = [
		{
			type: 'Hero',
			props: {
				title: 'This panel is a block tree',
				tagline: 'Rendered from JSON through the registry.'
			}
		},
		{
			type: 'Grid',
			children: [
				{
					type: 'Feature',
					props: {
						title: 'Static blocks',
						body: "Hero, Grid and Feature are region: 'raw' blocks, with no JavaScript."
					}
				},
				{
					type: 'Feature',
					props: {
						title: 'Only what is named',
						body: 'A page loads the code and styles of only the blocks it names.'
					}
				}
			]
		},
		{ type: 'CounterBlock', props: { label: 'Interactive block (wake: load)', start: 3 } }
	];
</script>

<div class="widget widget--fill blocks-demo">
	<div class="widget-head">
		<span class="widget-label">Block tree</span>
		<span class="widget-state">from JSON</span>
	</div>
	<BlockTree {tree} {registry} />
</div>

<style>
	.blocks-demo {
		gap: 0.6rem;
	}
</style>
