<script lang="ts">
	// A rich, INTERACTIVE result the server picks and fills — hydrates after it lands.
	let { name, tagline, lang, stars } = $props<{
		name: string;
		tagline: string;
		lang: string;
		stars: number;
	}>();
	let starred = $state(false);
</script>

<article class="pkg-card">
	<header class="pkg-card-head">
		<h4 class="pkg-card-name">{name}</h4>
		<span class="pkg-card-lang">{lang}</span>
	</header>
	<p class="pkg-card-tagline">{tagline}</p>
	<button
		type="button"
		class="pkg-card-star"
		class:on={starred}
		aria-pressed={starred}
		onclick={() => (starred = !starred)}
	>
		{starred ? '★' : '☆'}
		{stars + (starred ? 1 : 0)}
	</button>
</article>

<style>
	.pkg-card {
		display: grid;
		gap: 0.5rem;
		padding: 0.85rem 1rem;
		border: 1px solid var(--hair);
		background: var(--paper-2);
		color: var(--ink);
	}
	.pkg-card-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 1rem;
	}
	.pkg-card-name {
		margin: 0;
		font: 650 1.25rem/1.1 var(--font-body);
		font-stretch: 82%;
		letter-spacing: -0.03em;
		color: var(--ink);
	}
	.pkg-card-lang {
		font: 500 0.6875rem/1 var(--font-mono);
		letter-spacing: 0.06em;
		color: var(--ink-3);
	}
	.pkg-card-tagline {
		margin: 0;
		font-size: 0.9rem;
		color: var(--ink-2);
	}
	.pkg-card-star {
		justify-self: start;
		height: 30px;
		padding-inline: 0.75rem;
		border: 1px solid var(--g);
		border-radius: 0;
		background: var(--paper);
		color: var(--g-ink);
		font: 500 0.8125rem/1 var(--font-body);
		cursor: pointer;
		transition:
			background-color 120ms ease,
			scale 90ms ease-out;
	}
	.pkg-card-star.on {
		background: var(--g-soft);
	}
</style>
