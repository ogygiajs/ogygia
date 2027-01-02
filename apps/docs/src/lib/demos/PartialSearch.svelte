<script lang="ts">
	// Homepage partial demo: the server picks the component per result, signs it, and hands it back.
	// This island never imports PackageCard / EmptyResult — it renders whatever the wire delivers.
	//
	// Every search is a real round trip, a repeat of the same word included: a word already asked
	// for is refreshed, so the server renders it again. Svelte's async mode keeps a new `<Region>`
	// off screen until its answer is in (the old result stays), so the wait is shown here: `asking`
	// is set in its own update, before the search starts, and cleared when that search's region mounts.
	import '$lib/styles/widget.css';
	import { Region, type RegionValue } from 'ogygia';
	import type { Attachment } from 'svelte/attachments';
	import { search } from '$lib/partials/search.remote';

	let q = $state('svelte');
	let run = $state<{ n: number; of: Promise<RegionValue> } | null>(null);
	let asking = $state<number | null>(null);
	let count = 0;
	const busy = $derived(asking !== null);

	function ask(word: string): Promise<RegionValue> {
		const call = search(word);
		return call.ready ? call.refresh().then(() => call) : Promise.resolve(call);
	}

	function submit(e: SubmitEvent) {
		e.preventDefault();
		const n = ++count;
		const word = q;
		asking = n;
		setTimeout(() => {
			run = { n, of: ask(word) };
		});
	}

	const landed =
		(n: number): Attachment =>
		() => {
			if (asking === n) asking = null;
		};
</script>

<div class="widget widget--wide search-demo">
	<div class="widget-head">
		<span class="widget-label">Held region</span>
		<span class="widget-state">{busy ? 'asking the server' : run ? 'server-picked' : 'ready'}</span>
	</div>
	<form class="widget-row" onsubmit={submit}>
		<input
			class="widget-input"
			bind:value={q}
			placeholder="try: svelte, kit, vite, ogygia"
			aria-label="Search packages"
		/>
		<button type="submit" aria-busy={busy}>
			{#if busy}<span class="widget-spinner"></span>{/if}Search
		</button>
	</form>

	<div class={['search-demo-result', { 'is-busy': busy }]} aria-live="polite" aria-busy={busy}>
		{#if run}
			{#key run.n}
				<div class="search-demo-answer" {@attach landed(run.n)}>
					<Region of={run.of}>
						{#snippet placeholder()}
							<p class="widget-wait">
								<span class="widget-spinner"></span>the server is picking a component…
							</p>
						{/snippet}
					</Region>
				</div>
			{/key}
		{:else if !busy}
			<p class="widget-wait">Search to fetch a component from the server.</p>
		{/if}
		{#if busy}
			<p class="widget-wait search-demo-wait">
				<span class="widget-spinner"></span>the server is picking a component…
			</p>
		{/if}
	</div>
	<p class="widget-meta">each search is a new server round trip · the demo server waits 400ms</p>
</div>

<style>
	.search-demo-result {
		min-height: 6.5rem;
		display: grid;
		align-content: start;
	}
	.search-demo-result > :global(*) {
		grid-area: 1 / 1;
	}
	.search-demo-answer {
		transition: opacity 140ms ease;
	}
	.is-busy .search-demo-answer {
		opacity: 0.3;
	}
	.search-demo-wait {
		align-self: start;
		justify-self: start;
		padding: 0.5rem 0.65rem;
		border: 1px solid var(--hair);
		background: var(--paper);
	}
</style>
