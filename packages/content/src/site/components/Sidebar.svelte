<!--
@component
The nav tree, drawn: groups nest, leaves link, plain links pass through. A group the outline marks
`collapsed` folds (`collapsed: true` starts closed, unless it holds the current page). Pass the tree as `nav` (a
precomputed tree: transform it and hand it back), or a `site` to read it from. Draw a leaf yourself
with the `item` snippet; style the rest through the `.og-*` classes.
-->
<script lang="ts">
	import { untrack, type Snippet } from 'svelte';
	import { page } from '$app/state';
	import { scope, storage } from '@ogygia/machine';
	import { get_shell_context } from '../context.ts';
	import { page_reader } from '../page-reader.ts';
	import { roving } from './roving.ts';
	import type { Site } from '../site.ts';
	import type { NavLeaf, NavTree } from '../types.ts';

	const TRAILING_SLASHES_RE = /\/+$/;

	let {
		site,
		base,
		nav,
		item
	}: {
		site?: Site;
		base?: string;
		nav?: NavTree;
		/** Draw one leaf yourself: `{#snippet item(leaf, active)}…{/snippet}`. */
		item?: Snippet<[NavLeaf, boolean]>;
	} = $props();

	const ctx = get_shell_context();
	const the_base = $derived(base ?? ctx?.base ?? '');
	const fetched: NavTree = await untrack(() => {
		const from = site ?? ctx?.site;
		if (nav || !from) return [];
		const reader = page_reader(from, page.params.slug ?? '');
		return from.nav({ base: the_base, slug: reader.slug, context: reader.ctx ?? {} });
	});
	// @why a kept sidebar gets each page's tree as a new `nav` prop, without a re-mount (test: apps/docs/e2e/sidebar-keep.spec.ts › the sidebar is the same element after a navigation to another section, with the new tree)
	const tree: NavTree = $derived(nav ?? fetched);

	const path = $derived(page.url.pathname.replace(TRAILING_SLASHES_RE, ''));
	const here = (href: string): boolean => href.replace(TRAILING_SLASHES_RE, '') === path;

	function holds(list: NavTree): boolean {
		return list.some((n) =>
			n.kind === 'group' ? holds(n.items) : n.kind === 'leaf' && here(n.href)
		);
	}

	let nav_el: HTMLElement | null = $state(null);
	let scroller: HTMLElement | null = null;
	const save = () => {
		if (scroller) {
			try {
				storage.session()?.setItem(`og:sidenav:${the_base}`, String(scroller.scrollTop));
				// oxlint-disable-next-line ogygia/no-silent-failures -- no storage (private mode); the scroll position is not kept
			} catch {}
		}
	};
	function find_scroller(from: HTMLElement): HTMLElement | null {
		let el: HTMLElement | null = from;
		while (el && el !== document.body) {
			const o = getComputedStyle(el).overflowY;
			if ((o === 'auto' || o === 'scroll') && el.scrollHeight > el.clientHeight) return el;
			el = el.parentElement;
		}
		return null;
	}
	let first_sync = true;
	$effect(() => {
		void path;
		const el = nav_el;
		if (!el || el.offsetParent === null) return;
		scroller = find_scroller(el);
		if (!scroller) return;
		// @why the panel is the skin's, so the saver goes with the sidebar, not the panel (test: test/browser/sidebar.test.ts › lets go of the panel when it unmounts: scrolling the panel after saves nothing)
		const run = scope();
		run.on(scroller, 'scroll', save, { passive: true });
		let saved: number | null = null;
		try {
			const raw = storage.session()?.getItem(`og:sidenav:${the_base}`);
			saved = raw == null ? null : Number(raw);
			// oxlint-disable-next-line ogygia/no-silent-failures -- no storage (private mode); the scroll position is not kept
		} catch {}
		if (saved != null && Number.isFinite(saved)) scroller.scrollTop = saved;
		const active = el.querySelector<HTMLElement>('[aria-current="page"]');
		if (active) {
			const s_rect = scroller.getBoundingClientRect();
			const a_rect = active.getBoundingClientRect();
			const outside = a_rect.top < s_rect.top || a_rect.bottom > s_rect.bottom;
			// @why an active row out of view is centered in the panel (test: test/browser/sidebar.test.ts › centers the active row in the panel when it starts out of view)
			if (outside || (first_sync && saved == null)) {
				const target =
					scroller.scrollTop + (a_rect.top - s_rect.top) - s_rect.height / 2 + a_rect.height / 2;
				// @why the panel scrolls, never the page, as scrollIntoView would (test: test/browser/sidebar.test.ts › moves only the panel, never the page)
				scroller.scrollTo({
					top: Math.max(0, target),
					behavior: first_sync ? 'instant' : 'smooth'
				});
				save();
			}
		}
		first_sync = false;
		return () => run.close();
	});
</script>

{#snippet items(list: NavTree)}
	<ul class="og-nav-list">
		{#each list as node (node.kind === 'link' ? `L${node.href}` : node.kind === 'group' ? `G${node.label}` : node.slug)}
			{#if node.kind === 'group' && node.collapsed !== undefined}
				<li class="og-nav-group">
					<details class="og-nav-fold" open={!node.collapsed || holds(node.items)}>
						<summary class="og-nav-label"
							>{node.label}{#if node.badge}<span class="og-badge">{node.badge}</span>{/if}</summary
						>
						{@render items(node.items)}
					</details>
				</li>
			{:else if node.kind === 'group'}
				<li class="og-nav-group">
					<span class="og-nav-label"
						>{node.label}{#if node.badge}<span class="og-badge">{node.badge}</span>{/if}</span
					>
					{@render items(node.items)}
				</li>
			{:else if node.kind === 'link'}
				<li>
					<a class="og-nav-link og-nav-external" href={node.href}>{node.label}</a>
				</li>
			{:else if item}
				<li>{@render item(node, here(node.href))}</li>
			{:else}
				<li>
					<a
						class="og-nav-link"
						class:og-active={here(node.href)}
						aria-current={here(node.href) ? 'page' : undefined}
						href={node.href}
					>
						{#if here(node.href)}<span class="og-nav-chip" aria-hidden="true"></span>{/if}
						{node.title}{#if node.badge}<span class="og-badge">{node.badge}</span>{/if}
					</a>
				</li>
			{/if}
		{/each}
	</ul>
{/snippet}

<!-- Roving tabindex: the sidebar is ONE tab stop; Up/Down move between links (entry lands on the
     active page's link). Focus-only — Enter/click navigate natively. -->
<nav
	class="og-sidebar"
	style="view-transition-name: og-sidebar"
	aria-label="Documentation"
	bind:this={nav_el}
	{@attach roving({ selector: '.og-nav-link', orientation: 'vertical' })}
>
	{@render items(tree)}
</nav>

<style>
	@layer ogygia {
		:global(.og-nav-fold > .og-nav-label) {
			margin-top: 0;
			cursor: pointer;
			list-style: none;
		}
		:global(.og-nav-fold > .og-nav-label::-webkit-details-marker) {
			display: none;
		}
		:global(.og-nav-fold > .og-nav-label::after) {
			content: '';
			display: inline-block;
			width: 0.4em;
			height: 0.4em;
			margin-left: 0.5em;
			border-right: 1.5px solid currentColor;
			border-bottom: 1.5px solid currentColor;
			transform: rotate(-45deg);
			vertical-align: 0.15em;
		}
		:global(.og-nav-fold[open] > .og-nav-label::after) {
			transform: rotate(45deg);
		}
		:global(.og-nav-fold > .og-nav-list) {
			margin-bottom: 1.35rem;
		}
		:global(::view-transition-group(og-sidebar)) {
			z-index: 10;
			animation: none;
		}
		:global(::view-transition-old(og-sidebar)) {
			display: none;
		}
		:global(::view-transition-new(og-sidebar)) {
			animation: none;
		}
		/* @why a named layer is drawn without its scrolling panel's clip, so the panel becomes a group that holds the sidebar's layers and clips them to its box, where nested view-transition groups exist (test: packages/content/test/browser/sidebar.test.ts › rows scrolled out of the panel stay hidden mid-navigation, never painted over the page) */
		@supports (view-transition-group: contain) {
			:global(:has(> .og-sidebar)) {
				view-transition-name: og-sidebar-panel;
				view-transition-group: contain;
			}
			:global(::view-transition-group-children(og-sidebar-panel)) {
				overflow: clip;
			}
		}
	}
</style>
