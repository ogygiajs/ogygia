<!--
@component
The docs shell's mobile chrome, one island (the sheet's open state cannot bind across islands, and
the nav arrives as data). A bottom bar with search, theme and menu over one sheet with two views:
search opens the search view, menu the nav view (the contents tree and the footer actions).
Switching while open keeps the sheet open: the views crossfade and the height glides between them,
both skipped under reduced motion.

A link marked `nav: true` gives the menu two levels: a list of the links, where that one slides on
to the contents tree, and a back button there to slide back. The menu opens on the tree on a page
under `base`, and on the list anywhere else.
-->
<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { scope, type Scope } from '@ogygia/machine';
	import { fade } from 'svelte/transition';
	import BottomBar from './BottomBar.svelte';
	import Sheet from './Sheet.svelte';
	import Sidebar from './Sidebar.svelte';
	import ThemeToggle from './ThemeToggle.svelte';
	import Search from './Search.svelte';
	import Switcher from './Switcher.svelte';
	import type { NavTree } from '../types.ts';
	import type { Switcher as SwitcherData } from '../dimensions.ts';

	let {
		nav,
		base = '',
		home,
		brand = 'Docs',
		links = [],
		switcher = null,
		actions,
		top
	}: {
		nav: NavTree;
		base?: string;
		/** Where the brand links. Defaults to `base` (the docs root). */
		home?: string;
		brand?: string;
		/** The header's top links, shown above the tree in the nav view. A link with `nav: true`
		 *  leads to the tree instead: the menu then opens on a list of the links. */
		links?: { text: string; href: string; nav?: boolean }[];
		/** The version / locale switcher, every axis, shown above the tree in the nav view. */
		switcher?: SwitcherData | null;
		/** Header tools (a PORTABLE snippet) — cross the island boundary and come alive in the footer. */
		actions?: import('svelte').Snippet;
		/** The sidebar's top (the Shell's `side` snippet, portable like `actions`): pinned above the
		 *  nav tree in the NAV view, since on mobile this sheet IS the sidebar. In a two-level menu
		 *  (a link with `nav: true`) the way back heads the view, and this is pinned below the tree. */
		top?: import('svelte').Snippet;
	} = $props();

	let open = $state(false);
	let view = $state<'menu' | 'search'>('menu');
	/** where a two-level menu stands: the list of links, or the tree one of them leads to */
	let level = $state<'links' | 'nav'>('nav');
	let here = $state('');
	const into = $derived(links.find((l) => l.nav));
	const menu_open = $derived(open && view === 'menu');
	let swap_el = $state<HTMLElement | undefined>();
	// @why a view switch's frames and glide belong to the bar: they end when it unmounts (test: test/browser/shell-bar.test.ts › lets go of a switch in flight when it unmounts)
	const owner = scope();
	onDestroy(() => owner.close());
	let glide: Scope | null = null;

	const reduced = () =>
		typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	// @why pin the old height, render the new view, glide to its height, then back to auto: no jump (test: test/browser/shell-bar.test.ts › holds the height through a glide, then lets go when it ends)
	async function set_view(v: 'menu' | 'search') {
		if (view === v) return;
		const el = swap_el;
		// @why reduced motion: an instant swap (test: test/browser/shell-bar.test.ts › swaps at once under reduced motion: no height is pinned)
		if (!open || !el || reduced()) {
			view = v;
			return;
		}
		const h0 = el.offsetHeight;
		view = v;
		await tick();
		const target = el.lastElementChild as HTMLElement | null;
		const h1 = target?.offsetHeight ?? h0;
		glide?.close();
		const g = (glide = owner.child());
		el.style.height = `${h0}px`;
		g.defer(() => (el.style.height = ''));
		g.timeout(
			() =>
				g.timeout(() => {
					el.style.height = `${h1}px`;
					// @why no glide when the heights match or the skin has no height transition: nothing will end it (test: test/browser/shell-bar.test.ts › lets go of the pinned height when no glide runs)
					const glided = el
						.getAnimations?.()
						.find(
							(a) =>
								typeof CSSTransition !== 'undefined' &&
								a instanceof CSSTransition &&
								a.transitionProperty === 'height'
						);
					if (!glided) return g.close();
					glided.finished.then(
						() => g.close(),
						() => g.close()
					);
				}, 'frame'),
			'frame'
		);
	}

	const under_base = (path: string) =>
		!!base && (path === base || path.startsWith(`${base.replace(/\/$/, '')}/`));
	/** the link that names the part of the site this page is in: the same first path segment */
	const current = (href: string) => {
		const url = URL.parse(href, location.href);
		if (!url || url.origin !== location.origin) return undefined;
		const top = url.pathname.split('/')[1];
		return top && top === here.split('/')[1] ? 'page' : undefined;
	};
	/** the height a panel would take with nothing in it cut short: a scroller counts all it holds */
	function natural(panel: Element): number {
		let h = 0;
		for (const c of panel.children)
			h += c.classList.contains('og-sheet-scroll')
				? c.scrollHeight
				: (c as HTMLElement).offsetHeight;
		return h;
	}
	let track_el: HTMLElement | undefined;
	/** the strip takes the height of the panel in view, as far as the sheet has room */
	function fit() {
		const track = track_el;
		const panel = track?.children[level === 'nav' ? 1 : 0];
		if (!track || !panel) return;
		const sheet = track.closest<HTMLElement>('.og-sheet');
		let room = Infinity;
		if (sheet) {
			const max = parseFloat(getComputedStyle(sheet).maxHeight);
			if (Number.isFinite(max)) room = max - (sheet.offsetHeight - track.offsetHeight);
		}
		track.style.height = `${Math.min(natural(panel), room)}px`;
	}
	/** the strip is fitted whenever what is in it changes size, for as long as it is there */
	function strip(node: HTMLElement) {
		const s = owner.child();
		track_el = node;
		fit();
		const watcher = s.watch(new ResizeObserver(() => fit()));
		for (const panel of node.children)
			for (const c of panel.children)
				watcher.observe(c.classList.contains('og-sheet-scroll') ? (c.firstElementChild ?? c) : c);
		return () => {
			track_el = undefined;
			s.close();
		};
	}
	function slide(to: 'links' | 'nav') {
		level = to;
		fit();
	}
	/** once a slide lands, the focus moves to the way across, as it was pressed to come here */
	function landed(e: TransitionEvent) {
		if (e.target !== e.currentTarget || e.propertyName !== 'transform') return;
		const track = e.currentTarget as HTMLElement;
		if (!track.contains(document.activeElement)) return;
		track
			.querySelector<HTMLElement>(level === 'nav' ? '.og-sheet-back' : '.og-sheet-into')
			?.focus();
	}
	function openMenu() {
		here = location.pathname;
		level = into && !under_base(here) ? 'links' : 'nav';
		// oxlint-disable-next-line ogygia/no-silent-failures -- a view switch only waits a tick and sets styles
		if (open) void set_view('menu');
		else {
			view = 'menu';
			open = true;
		}
	}
	function openSearch() {
		// oxlint-disable-next-line ogygia/no-silent-failures -- a view switch only waits a tick and sets styles
		if (open) void set_view('search');
		else {
			view = 'search';
			open = true;
		}
	}
</script>

<BottomBar>
	{#snippet lead()}
		<a class="og-cbar-brand" href={home || base || '/'}>{brand}</a>
	{/snippet}
	{#snippet actions()}
		<button
			type="button"
			class="og-cbar-btn"
			data-ph-sheet-toggle
			aria-label={open && view === 'search' ? 'Close search' : 'Search'}
			aria-expanded={open && view === 'search'}
			onclick={() => (open && view === 'search' ? (open = false) : openSearch())}
		>
			<svg
				width="18"
				height="18"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2"
				stroke-linecap="round"
				aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg
			>
		</button>
		<ThemeToggle />
		<button
			type="button"
			class="og-cbar-btn og-cbar-menu"
			data-ph-sheet-toggle
			aria-label={menu_open ? 'Close menu' : 'Open menu'}
			aria-expanded={menu_open}
			onclick={() => (menu_open ? (open = false) : openMenu())}
		>
			<span class="og-cbar-bars" class:og-open={menu_open}
				><span></span><span></span><span></span></span
			>
		</button>
	{/snippet}
</BottomBar>

<!-- ONE sheet, two views. Switching views crossfades the content while the wrapper's height glides
     (see set_view) — never a close/reopen, never a height jump. -->
<Sheet bind:open label={view === 'search' ? 'Search' : 'Navigation'}>
	<!-- The bar is kept across navigations, so a link picked here closes the sheet itself (test:
	     apps/docs/e2e/shellbar-keep.spec.ts). -->
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class="og-sheet-swap"
		bind:this={swap_el}
		onclick={(e) => {
			// (only a click that navigates this tab: one that opens elsewhere, or that a handler
			// prevented, leaves the visitor here with the menu still open)
			if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
				return;
			const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
			if (a && !a.hasAttribute('download') && (a.getAttribute('target') ?? '_self') === '_self')
				open = false;
		}}
	>
		{#key view}
			<div
				class="og-sheet-view"
				in:fade={{ duration: reduced() ? 0 : 160 }}
				out:fade={{ duration: reduced() ? 0 : 110 }}
			>
				{#if view === 'search'}
					<!-- The dedicated SEARCH view: just the inline brick — the input gets the surface. -->
					<div class="og-sheet-scroll">
						<div class="og-cbar-search"><Search {base} mode="inline" placeholder="Search…" /></div>
					</div>
				{:else if into}
					<!-- Two levels on one strip: the list and the tree side by side. The strip slides
					     between them while its height follows the panel in view, on one curve. -->
					<div
						class="og-sheet-track"
						class:og-deep={level === 'nav'}
						{@attach strip}
						ontransitionend={landed}
					>
						<div class="og-sheet-panel" inert={level !== 'links'}>
							<nav class="og-sheet-menu og-sheet-scroll" aria-label="Primary">
								{#each links as l (l.href)}
									{#if l.nav}
										<button
											type="button"
											class="og-sheet-item og-sheet-into"
											onclick={() => slide('nav')}
										>
											<span>{l.text}</span>
											<svg
												width="16"
												height="16"
												viewBox="0 0 24 24"
												fill="none"
												stroke="currentColor"
												stroke-width="2"
												stroke-linecap="round"
												aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg
											>
										</button>
									{:else}
										<a class="og-sheet-item" href={l.href} aria-current={current(l.href)}
											>{l.text}</a
										>
									{/if}
								{/each}
							</nav>
						</div>
						<div class="og-sheet-panel" inert={level !== 'nav'}>
							<button type="button" class="og-sheet-back" onclick={() => slide('links')}>
								<svg
									width="16"
									height="16"
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									stroke-width="2"
									stroke-linecap="round"
									aria-hidden="true"><path d="m15 6-6 6 6 6" /></svg
								>
								<span>{into.text}</span>
							</button>
							{#if switcher?.length}<div class="og-sheet-chrome"><Switcher {switcher} /></div>{/if}
							<div class="og-sheet-scroll">
								<Sidebar {nav} {base} />
							</div>
							{#if top}<div class="og-sheet-top og-sheet-top-end">{@render top()}</div>{/if}
						</div>
					</div>
				{:else}
					<!-- The NAV view is just the contents tree — the page outline lives IN the page
					     (Doc's mobile inline "On this page"), not buried in the nav sheet. The sidebar's
					     top (`side`) stays pinned above it while the tree scrolls. -->
					{#if top}<div class="og-sheet-top">{@render top()}</div>{/if}
					{#if links.length || switcher?.length}
						<div class="og-sheet-chrome">
							{#if switcher?.length}<Switcher {switcher} />{/if}
							{#if links.length}
								<nav class="og-sheet-links" aria-label="Primary">
									{#each links as l (l.href)}<a class="og-cheader-link" href={l.href}>{l.text}</a
										>{/each}
								</nav>
							{/if}
						</div>
					{/if}
					<div class="og-sheet-scroll">
						<Sidebar {nav} {base} />
					</div>
				{/if}
			</div>
		{/key}
	</div>

	{#snippet footer()}
		{#if view !== 'search' && actions}<div class="og-cbar-actions">{@render actions()}</div>{/if}
	{/snippet}
</Sheet>

<svelte:window onhashchange={() => (open = false)} />
