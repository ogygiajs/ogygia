<script lang="ts">
	/**
	 * The bottom of every page that isn't the homepage: a short band of the homepage's carved sea,
	 * with a kelp stem and a coral head at its ends, then the credit line. The art is the same baked
	 * WebP the homepage uses, so it costs a few lazy images and no script.
	 */
	import Waves from './Waves.svelte';
	import kelp from './kelp-380.webp?url';
	import coral from './coral-480.webp?url';
</script>

<footer class="sea-foot">
	<div class="band" aria-hidden="true">
		<img class="life kelp" src={kelp} alt="" loading="lazy" decoding="async" />
		<img class="life coral" src={coral} alt="" loading="lazy" decoding="async" />
		<Waves class="sea-foot-waves" rows={2} />
	</div>
	<div class="line">
		<span>ogygia · MIT · named for Calypso's island</span>
		<span class="links">
			<span>Built with ogygia by <a href="https://puruvj.dev">puruvj.dev</a></span>
			<a href="https://github.com/ogygiajs/ogygia" target="_blank" rel="noreferrer">GitHub</a>
			<a href="https://www.npmjs.com/package/ogygia" target="_blank" rel="noreferrer">npm</a>
		</span>
	</div>
</footer>

<style>
	.sea-foot {
		margin-top: 4rem;
		border-top: 1px solid var(--rule);
	}
	.band {
		position: relative;
		height: 140px;
		overflow: hidden;
	}
	.band :global(.sea-foot-waves) {
		position: absolute;
		inset: auto 0 0;
		height: 88px;
	}
	.life {
		position: absolute;
		bottom: 0;
		z-index: 1;
		width: auto;
		pointer-events: none;
	}
	.kelp {
		left: 6%;
		height: 132px;
	}
	.coral {
		right: 8%;
		height: 96px;
	}
	.line {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem 1.5rem;
		justify-content: space-between;
		padding: 1.25rem 1.5rem 2rem;
		border-top: 1px solid var(--rule);
		font: 0.75rem/1.5 var(--font-mono);
		text-transform: lowercase;
		color: var(--ink-3);
	}
	.links {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem 1.25rem;
	}
	.line a {
		color: var(--ink-2);
		text-decoration: underline;
		text-decoration-color: color-mix(in srgb, var(--g) 50%, transparent);
		text-underline-offset: 0.3em;
	}
	.line a:hover {
		color: var(--g-ink);
	}
	@media (max-width: 720px) {
		.band {
			height: 110px;
		}
		.band :global(.sea-foot-waves) {
			height: 64px;
		}
		.kelp {
			height: 104px;
		}
		.coral {
			height: 72px;
		}
		.line {
			padding: 1rem 1rem 1.5rem;
		}
	}
</style>
