<script lang="ts">
	/**
	 * A strip of open sea, carved in the island's long lines (scripts/sea-art.ts bakes it), in the
	 * look that matches the theme. Decorative: the page lays it along its rules.
	 */
	import light1440 from './waves-light-1440.webp?url';
	import light2880 from './waves-light-2880.webp?url';
	import dark1440 from './waves-dark-1440.webp?url';
	import dark2880 from './waves-dark-2880.webp?url';

	/** `rows` strips stacked, every other one mirrored, so a tall band never stretches the lines */
	let { class: cls = '', rows = 1 }: { class?: string; rows?: number } = $props();
</script>

<div class="waves {cls}" aria-hidden="true">
	{#each { length: rows }, i (i)}
		<div class={['strip', { flip: i % 2 === 1 }]}>
			<div class="tiles">
				{#each [0, 1, 2] as copy (copy)}
					<img
						class="light"
						src={light1440}
						srcset="{light1440} 1440w, {light2880} 2880w"
						sizes="100vw"
						alt=""
						loading="lazy"
						decoding="async"
					/>
					<img
						class="dark"
						src={dark1440}
						srcset="{dark1440} 1440w, {dark2880} 2880w"
						sizes="100vw"
						alt=""
						loading="lazy"
						decoding="async"
					/>
				{/each}
			</div>
		</div>
	{/each}
</div>

<style>
	.waves {
		display: flex;
		flex-direction: column;
		overflow: hidden;
		pointer-events: none;
	}
	.strip {
		flex: 1;
		min-height: 0;
	}
	.flip {
		scale: -1 1;
	}
	/* each strip is the tile at its own shape, repeated: it wraps, so the copies join without a seam,
	   and three of them cover a wide screen */
	.strip {
		overflow: hidden;
	}
	.tiles {
		display: flex;
		width: max-content;
		height: 100%;
	}
	img {
		display: block;
		flex: none;
		width: auto;
		height: 100%;
		aspect-ratio: 25;
	}
	.light {
		display: none;
	}
	:global(:root:is([data-theme='light'], .__theme-light)) .light {
		display: block;
	}
	:global(:root:is([data-theme='light'], .__theme-light)) .dark {
		display: none;
	}
	@media (prefers-color-scheme: light) {
		:global(:root:not([data-theme='dark'], [data-theme='light'])) .light {
			display: block;
		}
		:global(:root:not([data-theme='dark'], [data-theme='light'])) .dark {
			display: none;
		}
	}
</style>
