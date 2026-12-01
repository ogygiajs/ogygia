<script lang="ts">
	type Row = {
		name: string;
		wake: string;
		js: string;
		state: string;
		kind: 'island' | 'lake' | 'hole';
		cold?: boolean;
	};

	const rows: Row[] = [
		{ name: 'SearchBox', wake: 'load', js: '4.2 KB', state: 'hydrated', kind: 'island' },
		{
			name: 'CartButton',
			wake: 'visible',
			js: '3.1 KB',
			state: 'cold',
			kind: 'island',
			cold: true
		},
		{ name: 'Account', wake: 'hole', js: '0 B', state: 'filled', kind: 'hole' },
		{ name: 'Article', wake: 'lake', js: '0 B', state: 'filled', kind: 'lake' }
	];
	const tabs = [
		'Lens',
		'Page',
		'Record',
		'Hydration',
		'Bytes',
		'Wire',
		'Hub',
		'Nav',
		'Timeline',
		'Profiler'
	];
</script>

<figure class="dock-sketch">
	<div class="page" aria-hidden="true">
		<div class="page-bar">
			<span class="dot"></span><span class="dot"></span><span class="dot"></span>
			<span class="url">localhost:5173/shop</span>
		</div>
		<div class="page-body">
			<div class="row">
				<span class="logo"></span>
				<div class="box island">
					<span class="tag">SearchBox · load</span><span class="fake input"></span>
				</div>
				<div class="box hole">
					<span class="tag">Account · hole</span><span class="fake pill"></span>
				</div>
			</div>
			<div class="box lake tall">
				<span class="tag">Article · lake · 0 B</span>
				<span class="fake line w90"></span>
				<span class="fake line w75"></span>
				<span class="fake line w85"></span>
				<span class="fake line w60"></span>
			</div>
			<div class="box island cold">
				<span class="tag">CartButton · visible · cold</span><span class="fake btn"></span>
			</div>
		</div>
	</div>

	<div class="dock">
		<div class="dock-title" aria-hidden="true">
			<span class="brand"><span class="led"></span>og devtools</span>
			<span class="dock-ctl">⇲ &nbsp;✕</span>
		</div>
		<div class="tabs" aria-hidden="true">
			{#each tabs as t (t)}
				<span class="tab" class:on={t === 'Lens'}>{t}</span>
			{/each}
		</div>
		<div class="lens">
			<div class="actions" aria-hidden="true">
				<span class="act on">show overlay</span>
				<span class="act">pick on page</span>
			</div>
			<p class="sum">2 islands · 1 lake · 1 hole · <b>7.3 KB</b> JS · 1 cold</p>
			<div class="grid" role="table" aria-label="Regions on the page">
				<div class="tr head" role="row">
					<span role="columnheader">island</span><span role="columnheader">wake</span><span
						role="columnheader">js + deps</span
					><span role="columnheader">state</span>
				</div>
				{#each rows as r (r.name)}
					<div class="tr" class:hot={r.name === 'SearchBox'} role="row">
						<span role="cell"><i class="sw {r.kind}"></i>{r.name}</span>
						<span role="cell">{r.wake}</span>
						<span role="cell">{r.js}</span>
						<span role="cell" class:cold={r.cold}>{r.state}</span>
					</div>
				{/each}
			</div>
		</div>
	</div>
	<figcaption>
		A sketch of the dock's Lens tab: each region outlined on the page, and listed with its wake, its
		JS cost and its state.
	</figcaption>
</figure>

<style>
	.dock-sketch {
		--k-island: var(--g);
		--k-lake: #7ec8e0;
		--k-hole: #e0b46f;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 0;
		margin: 1.5rem 0;
		border: 1px solid var(--rule);
		background: var(--paper);
		box-shadow: 8px 8px 0 var(--g-soft);
		font: 0.75rem/1.3 var(--font-mono);
		color: var(--ink-2, var(--text));
	}
	figcaption {
		grid-column: 1 / -1;
		padding: 0.7rem 1rem;
		border-top: 1px solid var(--rule);
		font: 0.6875rem/1.5 var(--font-mono);
		color: var(--ink-3);
	}

	/* the page under the dock */
	/* the dock docks to the bottom of the page, as the real one does */
	.page {
		border-bottom: 1px solid var(--rule);
		min-width: 0;
	}
	.page-bar {
		display: flex;
		align-items: center;
		gap: 0.3rem;
		height: 2rem;
		padding: 0 0.7rem;
		border-bottom: 1px solid var(--rule);
		background: var(--paper-2);
	}
	.dot {
		width: 0.45rem;
		height: 0.45rem;
		border-radius: 50%;
		background: var(--rule);
	}
	.url {
		margin-left: 0.6rem;
		color: var(--ink-3);
		font-size: 0.625rem;
	}
	.page-body {
		display: grid;
		gap: 0.7rem;
		padding: 0.9rem;
	}
	.row {
		display: grid;
		grid-template-columns: auto 1fr auto;
		gap: 0.6rem;
		align-items: stretch;
	}
	.box.hole {
		min-width: 6.25rem;
	}
	.logo {
		width: 1.6rem;
		background: color-mix(in srgb, var(--ink-3) 30%, transparent);
	}
	.box {
		position: relative;
		display: grid;
		gap: 0.35rem;
		padding: 1.25rem 0.55rem 0.55rem;
		border: 1.5px solid var(--k);
		background: color-mix(in srgb, var(--k) 9%, transparent);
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
	.box.cold {
		border-style: dashed;
	}
	.tag {
		position: absolute;
		top: 0;
		left: 0;
		padding: 0.12rem 0.35rem;
		background: var(--k);
		color: #08110c;
		font-size: 0.5625rem;
		white-space: nowrap;
	}
	.fake {
		display: block;
		background: color-mix(in srgb, var(--ink-3) 28%, transparent);
	}
	.input {
		height: 0.9rem;
	}
	.pill {
		width: 2.4rem;
		height: 0.9rem;
	}
	.line {
		height: 0.42rem;
	}
	.w90 {
		width: 90%;
	}
	.w85 {
		width: 85%;
	}
	.w75 {
		width: 75%;
	}
	.w60 {
		width: 60%;
	}
	.btn {
		width: 5rem;
		height: 1.1rem;
	}

	/* the dock */
	.dock {
		display: flex;
		flex-direction: column;
		min-width: 0;
		background: var(--paper);
	}
	.dock-title {
		display: flex;
		align-items: center;
		justify-content: space-between;
		height: 2rem;
		padding: 0 0.7rem;
		border-bottom: 1px solid var(--rule);
		background: var(--paper-2);
	}
	.brand {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		font-weight: 700;
		color: var(--text);
	}
	.led {
		width: 0.45rem;
		height: 0.45rem;
		border-radius: 50%;
		background: var(--g);
	}
	.dock-ctl {
		color: var(--ink-3);
	}
	.tabs {
		display: flex;
		overflow: hidden;
		border-bottom: 1px solid var(--rule);
		white-space: nowrap;
	}
	.tab {
		padding: 0.45rem 0.6rem;
		color: var(--ink-3);
		font-size: 0.6875rem;
	}
	.tab.on {
		color: var(--text);
		box-shadow: inset 0 -2px 0 var(--g);
	}
	.lens {
		padding: 0.7rem;
		overflow-x: auto;
	}
	.actions {
		display: flex;
		gap: 0.4rem;
	}
	.act {
		padding: 0.25rem 0.5rem;
		border: 1px solid var(--rule);
		font-size: 0.6875rem;
	}
	.act.on {
		border-color: var(--g);
		color: var(--g-ink);
		background: color-mix(in srgb, var(--g) 12%, transparent);
	}
	.sum {
		margin: 0.6rem 0;
		color: var(--ink-3);
		font-size: 0.6875rem;
	}
	.sum b {
		color: var(--text);
		font-weight: 600;
	}
	.grid {
		font-size: 0.6875rem;
	}
	.tr {
		display: grid;
		grid-template-columns: 1.6fr 1fr 1fr 1fr;
		gap: 0.4rem;
		padding: 0.35rem 0.4rem;
		border-bottom: 1px solid var(--hair);
		white-space: nowrap;
		color: var(--text);
	}
	.tr > span {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.tr.head {
		border-bottom-color: var(--rule);
		color: var(--ink-3);
	}
	.tr.hot {
		background: color-mix(in srgb, var(--g) 10%, transparent);
	}
	.cold {
		color: var(--k-hole);
	}
	.sw {
		display: inline-block;
		width: 0.5rem;
		height: 0.5rem;
		margin-right: 0.4rem;
		vertical-align: 0.05em;
	}
	.sw.island {
		background: var(--k-island);
	}
	.sw.lake {
		background: var(--k-lake);
	}
	.sw.hole {
		background: var(--k-hole);
	}
</style>
