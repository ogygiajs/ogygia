<script lang="ts">
	import { scope, type Scope } from '@ogygia/machine';

	type Kind = 'island' | 'lake' | 'hole';
	type TabId = 'lens' | 'page' | 'record' | 'hydration' | 'bytes' | 'wire' | 'timeline';
	type Region = {
		id: string;
		name: string;
		kind: Kind;
		wake: string;
		/** when it wakes after the run starts, ms; `null` waits for a scroll */
		at: number | null;
		js: number;
		/** the props as the island's card decodes them; '' for a lake, which is sent none */
		props: string;
		/** the props' size on the wire, bytes (the Wire tab shows sizes, never the data) */
		props_bytes: number | null;
		/** a fingerprint ('' for holes and lakes, which the server sends without one) */
		fp: string;
		hydrate: number;
		/** woke with different markup: the Hydration tab's difference, server against browser */
		changed?: { removed: string; added: string };
	};

	let { tab = 'lens' }: { tab?: TabId; pair?: boolean } = $props();

	const REGIONS: readonly Region[] = [
		{
			id: 'search',
			name: 'SearchBox',
			kind: 'island',
			wake: 'load',
			at: 140,
			js: 4.2,
			props: '{ "placeholder": "Search the shop" }',
			props_bytes: 31,
			fp: '3f9a0c21',
			hydrate: 3.1
		},
		{
			id: 'account',
			name: 'Account',
			kind: 'hole',
			wake: 'hole',
			at: 420,
			js: 0,
			props: '{ }',
			props_bytes: 2,
			fp: '',
			hydrate: 0
		},
		{
			id: 'article',
			name: 'Article',
			kind: 'lake',
			wake: 'lake',
			at: 0,
			js: 0,
			props: '',
			props_bytes: null,
			fp: '',
			hydrate: 0
		},
		{
			id: 'reviews',
			name: 'Reviews',
			kind: 'island',
			wake: 'idle',
			at: 900,
			js: 6.8,
			props: '{ "productId": 42, "rows": [12 items] }',
			props_bytes: 1840,
			fp: 'c7d24e90',
			hydrate: 7.4,
			changed: { removed: '<time>3 May</time>', added: '<time>May 3</time>' }
		},
		{
			id: 'cart',
			name: 'CartButton',
			kind: 'island',
			wake: 'visible',
			at: null,
			js: 3.1,
			props: '{ "count": 2 }',
			props_bytes: 11,
			fp: '81be5f07',
			hydrate: 2.2
		}
	];
	const TABS: readonly { id: TabId; label: string }[] = [
		{ id: 'lens', label: 'Lens' },
		{ id: 'page', label: 'Page' },
		{ id: 'record', label: 'Record' },
		{ id: 'hydration', label: 'Hydration' },
		{ id: 'bytes', label: 'Bytes' },
		{ id: 'wire', label: 'Wire' },
		{ id: 'timeline', label: 'Timeline' }
	];

	// svelte-ignore state_referenced_locally
	let active = $state<TabId>(tab);
	let overlay = $state(true);
	let picking = $state(false);
	/** the Hydration row whose difference is open */
	let diff_open = $state<string | null>(null);
	let picked = $state<string | null>(null);
	let hovered = $state<string | null>(null);
	/** when each region woke in the current run, ms from its start */
	let woke = $state<Record<string, number>>({
		search: 140,
		account: 420,
		reviews: 900
	});
	let running = $state(false);
	let jitter = $state(1);
	let recording = $state(false);
	let clicks = $state<{ name: string; at: number; note: string }[]>([]);
	/** the region `scroll to it ›` just flashed */
	let flashed = $state<string | null>(null);

	let run_scope: Scope | null = null;
	let started = 0;

	const ms = (n: number) => `${Math.round(n * jitter)} ms`;
	const kb = (n: number) => (n ? `${(n * jitter).toFixed(1)} KB` : '0 B');
	const state_of = (r: Region) =>
		r.kind === 'island'
			? woke[r.id] !== undefined
				? 'hydrated'
				: 'cold'
			: woke[r.id] !== undefined
				? 'filled'
				: 'pending';
	const islands = REGIONS.filter((r) => r.kind === 'island');
	const awake = (r: Region) => woke[r.id] !== undefined;
	/** an island's JS as the Lens shows it: `—` until it has woken (its code isn't in yet) */
	const js_of = (r: Region) => (r.kind !== 'island' ? '0 B' : awake(r) ? kb(r.js) : '—');
	const total_js = $derived(islands.filter(awake).reduce((s, r) => s + r.js, 0) * jitter);
	const hydration_of = (r: Region) =>
		!awake(r) ? 'asleep' : r.changed ? 'markup changed' : 'clean';
	/** the Hydration tab's order: worst first */
	const RANK: readonly string[] = ['markup changed', 'asleep', 'clean'];
	const by_rank = $derived(
		[...islands].sort((a, b) => RANK.indexOf(hydration_of(a)) - RANK.indexOf(hydration_of(b)))
	);
	const hydration_counts = $derived.by(() => {
		const c: Record<string, number> = {};
		for (const r of by_rank) c[hydration_of(r)] = (c[hydration_of(r)] ?? 0) + 1;
		return Object.entries(c);
	});
	function press_hydration(r: Region) {
		if (r.changed && awake(r)) diff_open = diff_open === r.id ? null : r.id;
		else picked = r.id;
	}
	const cold = $derived(islands.filter((r) => woke[r.id] === undefined).length);
	const end = $derived(Math.max(1200, ...Object.values(woke)) + 100);
	// when an awake island finished hydrating, in ms after the run started
	const done_at = (r: Region) =>
		woke[r.id] === undefined ? undefined : woke[r.id] + r.hydrate * jitter;
	const pct_of = (ms: number) => (ms / end) * 100;

	function run() {
		run_scope?.close();
		const s = scope();
		run_scope = s;
		started = performance.now();
		jitter = 0.85 + Math.random() * 0.35;
		woke = {};
		picked = null;
		running = true;
		for (const r of REGIONS) {
			if (r.at === null || r.at === 0) continue;
			const at = Math.round(r.at * jitter);
			s.timeout(() => (woke = { ...woke, [r.id]: at }), at);
		}
		s.timeout(() => (running = false), Math.round(1000 * jitter));
	}

	function scroll_to_cart() {
		if (woke.cart !== undefined) return;
		woke = { ...woke, cart: Math.round(performance.now() - started) || 1500 };
	}

	/** A click on the page. In pick mode it opens the card (as the dock). Otherwise a press on a cold
	 *  island wakes it and its click is replayed, and while recording every click is logged. */
	function poke(r: Region) {
		if (picking && !recording) {
			picking = false;
			overlay = false;
			picked = r.id;
			return;
		}
		const at = Math.round(performance.now() - started);
		let note = '';
		if (r.kind === 'island' && woke[r.id] === undefined) {
			woke = { ...woke, [r.id]: at };
			note = 'woke it, click replayed';
		}
		if (recording) clicks = [...clicks, { name: r.name, at, note }];
	}

	function scroll_to(r: Region) {
		flashed = r.id;
		run_scope?.timeout(() => (flashed = null), 700);
	}

	/** the run's timers and the Esc key belong to the mock: let them go when it leaves the page. The
	 *  page before any run reads as a run that started when the mock mounted. */
	function owner(_: HTMLElement) {
		started = performance.now();
		run_scope = scope();
		const keys = scope();
		keys.on(window, 'keydown', (e: KeyboardEvent) => {
			if (e.key === 'Escape' && picking) picking = false;
		});
		return () => {
			keys.close();
			run_scope?.close();
		};
	}

	const current = $derived(REGIONS.find((r) => r.id === picked) ?? null);

	const uid = $props.id();
	const TAB_KEYS: Readonly<Record<string, (i: number) => number>> = {
		ArrowRight: (i) => (i + 1) % TABS.length,
		ArrowLeft: (i) => (i - 1 + TABS.length) % TABS.length,
		Home: () => 0,
		End: () => TABS.length - 1
	};
	/** The tab list's arrow keys, Home and End: move the selection and the focus together. */
	function tab_keys(e: KeyboardEvent & { currentTarget: HTMLElement }) {
		const step = TAB_KEYS[e.key];
		if (!step) return;
		e.preventDefault();
		const next = TABS[step(TABS.findIndex((t) => t.id === active))];
		active = next.id;
		e.currentTarget.ownerDocument.getElementById(`${uid}-tab-${next.id}`)?.focus();
	}
</script>

<div class="mock" {@attach owner}>
	<div class="page">
		<div class="bar">
			<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>
			<span class="url">localhost:5173/shop</span>
			<button class="run" onclick={run} disabled={running}>{running ? 'loading…' : '▶ run'}</button>
		</div>
		<div class={['body', { plain: !overlay }]}>
			<div class="row">
				<span class="logo" aria-hidden="true"></span>
				{@render box(REGIONS[0], 'wide')}
				{@render box(REGIONS[1], 'narrow')}
			</div>
			{@render box(REGIONS[2], 'tall')}
			<div class="row two">
				{@render box(REGIONS[3], '')}
				{@render box(REGIONS[4], '')}
			</div>
			{#if woke.cart === undefined}
				<button class="scroll" onclick={scroll_to_cart}>scroll CartButton into view ↓</button>
			{/if}
		</div>
	</div>

	<div class="dock">
		<div class="title">
			<span class="brand"><i class={['led', { busy: running }]}></i>ogygia devtools</span>
			<span class="hint">a mock of seven of the dock's ten tabs; the numbers are made up</span>
			<span class="chrome" aria-hidden="true">trace ✕</span>
		</div>
		<div class="tabs" role="tablist" aria-label="Dock tabs">
			{#each TABS as t (t.id)}
				<button
					role="tab"
					onkeydown={tab_keys}
					id="{uid}-tab-{t.id}"
					aria-selected={active === t.id}
					aria-controls="{uid}-panel"
					tabindex={active === t.id ? 0 : -1}
					class={{ on: active === t.id }}
					onclick={() => (active = t.id)}>{t.label}</button
				>
			{/each}
		</div>

		<div class="panel" role="tabpanel" id="{uid}-panel" aria-labelledby="{uid}-tab-{active}">
			{#if current}
				<div class="actions">
					<button class="back" onclick={() => (picked = null)}>‹ back</button>
					<button class="back" onclick={() => scroll_to(current)}>scroll to it ›</button>
				</div>
				<p class="card-title">
					<i class="sw {current.kind}"></i>{current.name}
					<span>{current.kind}{current.kind === 'island' ? ` · ${current.wake}` : ''}</span>
				</p>
				{#if current.kind === 'island'}
					<ol class="steps">
						<li>connected <b>+0 ms</b></li>
						<li>scheduled <b>+0 ms</b></li>
						{#if woke[current.id] !== undefined}
							<li>woke <b>+{woke[current.id]} ms</b></li>
							<li>hydrate <b>+{woke[current.id]} ms</b></li>
							<li>done <b>+{Math.round(woke[current.id] + current.hydrate * jitter)} ms</b></li>
						{:else}
							<li class="wait">waiting for {current.wake}…</li>
						{/if}
					</ol>
					{#if woke[current.id] !== undefined}
						<p class="kv"><span>hydrated in</span><b>{ms(current.hydrate)}</b></p>
					{/if}
					<p class="kv"><span>js + deps</span><b>{js_of(current)}</b></p>
					<p class="kv"><span>props</span><code>{current.props}</code></p>
				{:else}
					<p class="wait">no client lifecycle — pure server HTML</p>
				{/if}
			{:else if active === 'lens'}
				<div class="actions">
					<button class={{ on: overlay }} onclick={() => (overlay = !overlay)}
						>{overlay ? 'hide overlay' : 'show overlay'}</button
					>
					<button
						class={{ on: picking }}
						onclick={() => {
							picking = !picking;
							if (picking) overlay = true;
						}}>{picking ? 'click an island…' : 'pick on page'}</button
					>
					<span class="sum"
						>{islands.length} islands · 1 lake · 1 hole{#if total_js > 0}{' · '}<b
								>{total_js.toFixed(1)} KB</b
							>
							JS · {cold} cold{/if}</span
					>
				</div>
				{@render table(['island', 'wake', 'js + deps', 'state'], true, (r) => [
					r.wake,
					js_of(r),
					state_of(r)
				])}
			{:else if active === 'page'}
				<div class="metrics">
					{#each [['TTFB', ms(92)], ['FCP', ms(310)], ['LCP', ms(640)], ['CLS', (0.02 * jitter).toFixed(3)], ['INP', '—']] as [k, v] (k)}
						<div><span>{k}</span><b>{v}</b></div>
					{/each}
				</div>
				<ul class="findings">
					<li>
						<code>lcp-lazy</code> the largest image is <code>loading="lazy"</code>; load it eagerly
					</li>
					<li><code>render-blocking</code> one stylesheet blocks the first paint for {ms(260)}</li>
				</ul>
			{:else if active === 'hydration'}
				<div class="actions">
					{#each hydration_counts as [s, n] (s)}
						<span class={['badge', { cold: s === 'asleep', warn: s === 'markup changed' }]}
							>{s} {n}</span
						>
					{/each}
				</div>
				<div class="grid">
					{#each by_rank.map((r) => [r, hydration_of(r)] as const) as [r, s] (r.id)}
						<button
							class={['tr hy', { lit: hovered === r.id }]}
							onclick={() => press_hydration(r)}
							onpointerenter={() => (hovered = r.id)}
							onpointerleave={() => (hovered = null)}
						>
							<span class={['badge', { cold: s === 'asleep', warn: s === 'markup changed' }]}
								>{s}</span
							>
							<span>{r.name} <span class="wait">{r.wake}</span></span>
							{#if s === 'markup changed'}
								<span class="wait hint-line">click for the difference</span>
							{/if}
						</button>
						{#if diff_open === r.id && r.changed}
							<div class="diff">
								<p class="wait">server markup against the browser's first render: −1 +1 pieces</p>
								<code class="del">−{r.changed.removed}</code>
								<code class="add">+{r.changed.added}</code>
							</div>
						{/if}
					{/each}
				</div>
			{:else if active === 'bytes'}
				<div class="bytes">
					{#each islands as r (r.id)}
						<div class="b-row">
							<span>{r.name}</span>
							<span class="b-bar"><i style:width="{(r.js / 7) * 100}%"></i></span>
							<b>{js_of(r)}</b>
						</div>
					{/each}
					<p class="sum">shared with every island: <b>{kb(3.1)}</b> ogygia runtime</p>
				</div>
			{:else if active === 'wire'}
				{@render table(['island', 'mode', 'fp', 'props'], false, (r) => [
					r.kind === 'hole' ? 'server' : r.kind,
					r.fp || '—',
					r.props_bytes === null ? '—' : `${Math.round(r.props_bytes * jitter)} B`
				])}
				<p class="sum">document seeds: page <b>{kb(1.2)}</b></p>
			{:else if active === 'record'}
				<div class="actions">
					<button
						class={{ on: recording }}
						onclick={() => {
							recording = !recording;
							if (recording) clicks = [];
						}}>{recording ? '■ Stop' : '● Record'}</button
					>
					<span class="sum"
						>{recording
							? 'click regions on the page above'
							: `${clicks.length} clicks recorded`}</span
					>
				</div>
				<ul class="findings">
					{#each clicks as c, i (i)}
						<li>
							<code>{c.at} ms</code> click on {c.name}{#if c.note}<span class="wait"
									>{` · ${c.note}`}</span
								>{/if}
						</li>
					{:else}
						<li class="wait">nothing recorded yet</li>
					{/each}
				</ul>
			{:else if active === 'timeline'}
				<div class="timeline">
					<div class="t-row">
						<span>page / nav</span>
						<span class="t-track">
							<i class="dot" style:left="0%" title="boot"></i>
							{#if woke.account !== undefined}
								<i class="dot" style:left="{(woke.account / end) * 100}%" title="a hole's wake"></i>
							{/if}
						</span>
					</div>
					{#each islands.map((r) => [r, done_at(r)] as const) as [r, done] (r.id)}
						<div class="t-row">
							<span>{r.name}</span>
							<span class="t-track">
								{#if done !== undefined}
									<i style:left="0%" style:width="{pct_of(done)}%"></i>
									<span
										class={['dur', { inside: pct_of(done) > 60 }]}
										style:left={pct_of(done) > 60 ? null : `${pct_of(done)}%`}
										style:right={pct_of(done) > 60 ? `${100 - pct_of(done)}%` : null}
										>{Math.round(done)} ms</span
									>
								{:else}
									<i class="open" style:left="0%" style:width="100%"></i>
								{/if}
							</span>
						</div>
					{/each}
					<p class="sum">0 ms → {end} ms after the run started</p>
				</div>
			{/if}
		</div>
	</div>
</div>

{#snippet box(r: Region, size: string)}
	<button
		class={[
			'box',
			r.kind,
			size,
			{
				dashed: r.kind === 'island' && woke[r.id] === undefined,
				lit: hovered === r.id || picked === r.id || flashed === r.id,
				hl: (hovered === r.id && active === 'hydration' && !current) || flashed === r.id
			}
		]}
		onclick={() => poke(r)}
		onpointerenter={() => (hovered = r.id)}
		onpointerleave={() => (hovered = null)}
	>
		{#if overlay}<span class="tag"
				>{r.name} {r.wake}{r.kind === 'island' && awake(r) ? ` · ${kb(r.js)}` : ''}</span
			>{:else}<span class="vh">{r.name}</span>{/if}
		<span class="fake"></span>
		{#if r.kind === 'lake'}<span class="fake short"></span><span class="fake"></span>{/if}
	</button>
{/snippet}

{#snippet table(head: string[], clickable: boolean, cells: (r: Region) => string[])}
	{#if clickable}
		<div class="grid">
			<div class="tr head" aria-hidden="true">
				{#each head as h (h)}<span>{h}</span>{/each}
			</div>
			{#each REGIONS as r (r.id)}
				<button
					class={['tr', { lit: hovered === r.id }]}
					onclick={() => (picked = r.id)}
					onpointerenter={() => (hovered = r.id)}
					onpointerleave={() => (hovered = null)}
				>
					{@render row(r, cells, undefined)}
				</button>
			{/each}
		</div>
	{:else}
		<div class="grid" role="table" aria-label="{TABS.find((t) => t.id === active)?.label} tab">
			<div class="tr head" role="row">
				{#each head as h (h)}<span role="columnheader">{h}</span>{/each}
			</div>
			{#each REGIONS as r (r.id)}
				<div class="tr" role="row">{@render row(r, cells, 'cell')}</div>
			{/each}
		</div>
	{/if}
{/snippet}

{#snippet row(r: Region, cells: (r: Region) => string[], role: 'cell' | undefined)}
	<span {role}><i class="sw {r.kind}"></i>{r.name}</span>
	{#each cells(r) as c, i (i)}<span {role} class={{ cold: c === 'cold' }}>{c}</span>{/each}
{/snippet}

<style>
	.mock {
		--k-island: var(--g);
		/* the dock's own kind colours: lake amber, hole violet (BoundaryOverlay, LensTab) */
		--k-lake: light-dark(#925e11, #e8a23a);
		--k-hole: light-dark(#6d4ce9, #9b84f0);
		--k-cold: light-dark(#586b85, #94a3b8);
		--k-del: light-dark(#c92a2a, #e06c6c);
		--k-ink: light-dark(#f3f4ef, #08110c);
		border: 1px solid var(--rule);
		background: var(--paper);
		box-shadow: 8px 8px 0 var(--g-soft);
		font: 0.75rem/1.3 var(--font-mono);
		color: var(--text);
	}
	button {
		font: inherit;
		color: inherit;
		background: none;
		border: 0;
		padding: 0;
		cursor: pointer;
		text-align: left;
	}
	.bar,
	.title {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		height: 2.1rem;
		padding: 0 0.7rem;
		border-bottom: 1px solid var(--rule);
		background: var(--paper-2);
	}
	.dots {
		display: inline-flex;
		gap: 0.3rem;
	}
	.dots i {
		width: 0.45rem;
		height: 0.45rem;
		border-radius: 50%;
		background: var(--rule);
	}
	.url {
		flex: 1;
		color: var(--ink-3);
		font-size: 0.625rem;
	}
	.run {
		padding: 0.2rem 0.55rem;
		background: var(--g);
		color: var(--k-ink);
		font-weight: 700;
	}
	.run:disabled {
		opacity: 0.6;
		cursor: wait;
	}
	.body {
		display: grid;
		gap: 0.6rem;
		padding: 0.8rem;
		border-bottom: 1px solid var(--rule);
	}
	.row {
		display: grid;
		grid-template-columns: 1.4rem 1fr 6.5rem;
		gap: 0.5rem;
	}
	.row.two {
		grid-template-columns: 1fr 1fr;
	}
	.logo {
		background: color-mix(in srgb, var(--ink-3) 30%, transparent);
	}
	.box {
		position: relative;
		display: grid;
		gap: 0.3rem;
		align-content: end;
		min-height: 3rem;
		padding: 1.3rem 0.5rem 0.5rem;
		border: 1.5px solid var(--k);
		background: color-mix(in srgb, var(--k) 8%, transparent);
		transition:
			background 160ms ease,
			border-style 160ms ease;
	}
	.box.island {
		--k: var(--k-island);
	}
	.box.lake {
		--k: var(--k-lake);
	}
	.box.hole {
		--k: var(--k-hole);
	}
	.box.dashed {
		border-style: dashed;
	}
	.box.lit {
		background: color-mix(in srgb, var(--k) 22%, transparent);
	}
	.box.tall {
		min-height: 4.6rem;
	}
	.plain .box {
		border-color: transparent;
		background: none;
	}
	/* the Hydration tab (and scroll to it ›) light a region with or without the overlay */
	.plain .box.hl {
		border-color: var(--k);
		background: color-mix(in srgb, var(--k) 22%, transparent);
	}
	.tag {
		position: absolute;
		top: 0;
		left: 0;
		padding: 0.12rem 0.35rem;
		background: var(--k);
		color: var(--k-ink);
		font-size: 0.5625rem;
		white-space: nowrap;
	}
	.vh {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	.fake {
		display: block;
		height: 0.5rem;
		background: color-mix(in srgb, var(--ink-3) 28%, transparent);
	}
	.fake.short {
		width: 70%;
	}
	.scroll {
		justify-self: center;
		padding: 0.25rem 0.5rem;
		border: 1px dashed var(--rule);
		color: var(--ink-3);
		font-size: 0.6875rem;
	}

	.brand {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		font-weight: 700;
	}
	.led {
		width: 0.45rem;
		height: 0.45rem;
		border-radius: 50%;
		background: var(--g);
	}
	.led.busy {
		animation: blink 0.6s steps(2) infinite;
	}
	@keyframes blink {
		50% {
			opacity: 0.2;
		}
	}
	.hint {
		margin-left: auto;
		color: var(--ink-3);
		font-size: 0.625rem;
	}
	.chrome {
		color: var(--ink-3);
		font-size: 0.6875rem;
		white-space: nowrap;
	}
	.tabs {
		display: flex;
		flex-wrap: wrap;
		border-bottom: 1px solid var(--rule);
	}
	.tabs button {
		flex: none;
		padding: 0.5rem 0.6rem;
		color: var(--ink-3);
		font-size: 0.6875rem;
	}
	.tabs button:hover,
	.tabs button.on {
		color: var(--text);
	}
	.tabs button.on {
		box-shadow: inset 0 -2px 0 var(--g);
	}
	.panel {
		min-height: 13rem;
		padding: 0.7rem;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		margin-bottom: 0.6rem;
	}
	.actions button,
	.back {
		padding: 0.25rem 0.5rem;
		border: 1px solid var(--rule);
		font-size: 0.6875rem;
	}
	.actions button.on {
		border-color: var(--g);
		color: var(--g-ink);
		background: color-mix(in srgb, var(--g) 12%, transparent);
	}
	.sum {
		color: var(--ink-3);
		font-size: 0.6875rem;
	}
	.sum b {
		color: var(--text);
	}
	.grid {
		font-size: 0.6875rem;
	}
	.tr {
		display: grid;
		grid-template-columns: 1.5fr 1fr 1fr 1fr;
		gap: 0.4rem;
		width: 100%;
		padding: 0.35rem 0.4rem;
		border-bottom: 1px solid var(--hair);
		white-space: nowrap;
	}
	.tr > span {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.tr.head {
		border-bottom-color: var(--rule);
		color: var(--ink-3);
	}
	.tr.lit,
	button.tr:hover {
		background: color-mix(in srgb, var(--g) 10%, transparent);
	}
	.cold {
		color: var(--k-cold);
	}
	.tr.hy {
		grid-template-columns: auto 1fr;
	}
	.hint-line {
		grid-column: 1 / -1;
	}
	.badge {
		padding: 0.05rem 0.35rem;
		border: 1px solid var(--rule);
		font-size: 0.625rem;
		justify-self: start;
	}
	.badge.warn {
		border-color: var(--k-lake);
		color: var(--k-lake);
	}
	.diff {
		display: grid;
		gap: 0.2rem;
		padding: 0.4rem 0.6rem 0.6rem;
		border-bottom: 1px solid var(--hair);
	}
	.diff p {
		margin: 0;
	}
	.diff code {
		font: inherit;
	}
	.diff .del {
		color: var(--k-del);
	}
	.diff .add {
		color: var(--g-ink);
	}
	.sw {
		display: inline-block;
		width: 0.5rem;
		height: 0.5rem;
		margin-right: 0.4rem;
		background: var(--k-island);
	}
	.sw.lake {
		background: var(--k-lake);
	}
	.sw.hole {
		background: var(--k-hole);
	}
	.back {
		margin-bottom: 0.6rem;
	}
	.card-title {
		margin: 0 0 0.5rem;
		font-weight: 700;
	}
	.card-title span {
		font-weight: 400;
		color: var(--ink-3);
	}
	.steps {
		display: grid;
		gap: 0.25rem;
		margin: 0 0 0.6rem;
		padding: 0 0 0 1.1rem;
	}
	.steps b {
		float: right;
		font-weight: 400;
		color: var(--g-ink);
	}
	.wait {
		color: var(--ink-3);
	}
	.kv {
		display: flex;
		gap: 0.6rem;
		margin: 0.25rem 0;
	}
	.kv span {
		width: 5rem;
		flex: none;
		color: var(--ink-3);
	}
	.kv code {
		overflow-wrap: anywhere;
		font: inherit;
	}
	.metrics {
		display: grid;
		grid-template-columns: repeat(5, 1fr);
		gap: 1px;
		margin-bottom: 0.7rem;
		border: 1px solid var(--rule);
		background: var(--rule);
	}
	.metrics div {
		display: grid;
		gap: 0.2rem;
		padding: 0.45rem;
		background: var(--paper);
	}
	.metrics span {
		color: var(--ink-3);
		font-size: 0.5625rem;
	}
	.findings {
		display: grid;
		gap: 0.4rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.findings code {
		font: inherit;
		color: var(--g-ink);
	}
	.b-row,
	.t-row {
		display: grid;
		grid-template-columns: 6rem 1fr 3.5rem;
		align-items: center;
		gap: 0.5rem;
		margin-bottom: 0.4rem;
	}
	.t-row {
		grid-template-columns: 6rem 1fr;
	}
	.b-bar,
	.t-track {
		position: relative;
		height: 0.6rem;
		background: color-mix(in srgb, var(--ink-3) 15%, transparent);
	}
	.b-bar i {
		position: absolute;
		inset: 0 auto 0 0;
		background: var(--g);
	}
	.t-track i {
		position: absolute;
		top: 0;
		bottom: 0;
		background: var(--k-island);
	}
	.t-track i.open {
		background: color-mix(in srgb, var(--k-island) 35%, transparent);
		border-right: 2px dashed var(--k-island);
	}
	.t-track .dur {
		position: absolute;
		top: -0.15rem;
		margin-left: 0.3rem;
		color: var(--ink-3);
		font-size: 0.5625rem;
		white-space: nowrap;
	}
	.t-track .dur.inside {
		margin: 0 0.3rem 0 0;
		color: var(--k-ink);
	}
	.t-track i.dot {
		width: 0.4rem;
		margin-left: -0.2rem;
		border-radius: 50%;
		background: var(--k-cold);
	}
	@media (prefers-reduced-motion: reduce) {
		.led.busy {
			animation: none;
		}
	}
</style>
