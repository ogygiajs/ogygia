<script lang="ts">
	// The ONE site header, on the homepage and the docs alike: three blocks on one ruled row (the
	// name, search, then the links and tools), built from the content kit's own bricks (Search + ThemeToggle). On
	// docs it's passed to DocsShell as the `header` snippet (with `tools={null}`), so the sidebar
	// carries only the nav.
	import { page } from '$app/state';
	import Logo from '$lib/Logo.svelte';
	// Marked named imports: each is its own island (Search's ⌘K palette lazy-loads on first intent;
	// ThemeToggle writes data-theme + the og-theme key). Different schedules, so separate lines.
	import { Search as SearchBox } from '@ogygia/content' with { wake: 'idle' };
	import { ThemeToggle as Theme } from '@ogygia/content' with { wake: 'load' };

	import { GITHUB, SITE_LINKS } from '$lib/site-links';

	// the active link in the nav says which part of the site you're in; no separate crumb
	const here = (match: string) =>
		page.url.pathname === match || page.url.pathname.startsWith(`${match}/`) ? 'page' : undefined;
</script>

<header class="site-nav">
	<div class="site-nav-inner">
		<div class="site-cell site-id">
			<a class="site-brand" href="/" aria-label="ogygia home">
				<Logo size={22} decorative />
				<span class="site-brand-word">ogygia</span>
			</a>
		</div>
		<div class="site-cell site-search">
			<SearchBox base="/docs" placeholder="Search docs" />
		</div>
		<div class="site-cell site-tools">
			<nav class="site-links" aria-label="Primary">
				{#each SITE_LINKS as l (l.href)}
					<a href={l.href} aria-current={here(l.match)}>{l.text}</a>
				{/each}
			</nav>
			<Theme />
			<a
				class="site-gh"
				href={GITHUB}
				target="_blank"
				rel="noreferrer"
				aria-label="GitHub repository"
			>
				<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"
					><path
						d="M12 0C5.37 0 0 5.37 0 12c0 5.3 3.44 9.8 8.21 11.39.6.11.82-.26.82-.58v-2.23c-3.34.73-4.03-1.42-4.03-1.42-.55-1.39-1.33-1.76-1.33-1.76-1.09-.74.08-.73.08-.73 1.2.09 1.84 1.24 1.84 1.24 1.07 1.83 2.8 1.3 3.49.99.11-.78.42-1.3.76-1.6-2.66-.3-5.46-1.33-5.46-5.93 0-1.31.47-2.38 1.24-3.22-.12-.3-.54-1.52.12-3.18 0 0 1.01-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.29-1.55 3.3-1.23 3.3-1.23.66 1.66.24 2.88.12 3.18.77.84 1.24 1.91 1.24 3.22 0 4.61-2.8 5.62-5.48 5.92.43.37.81 1.1.81 2.22v3.29c0 .32.22.7.82.58A12.01 12.01 0 0 0 24 12c0-6.63-5.37-12-12-12Z"
					/></svg
				>
			</a>
		</div>
	</div>
</header>

<style>
	/* FIXED, not sticky: the macOS rubber-band overscroll drags sticky elements with the document but
	   leaves fixed ones pinned (like the sidebar), so the header stays put during the elastic recoil. */
	.site-nav {
		position: fixed;
		top: 0;
		left: 0;
		right: 0;
		z-index: 60;
		background: var(--line-strong);
		border-bottom: 1px solid var(--line-strong);
	}
	/* three blocks with 1px rules between them: the rule colour shows through the gaps */
	.site-nav-inner {
		display: grid;
		grid-template-columns: calc(var(--side-w) - 1px) minmax(0, 1fr) auto;
		gap: 1px;
		height: calc(3.5rem - 1px);
	}
	.site-cell {
		display: flex;
		align-items: center;
		gap: 1.25rem;
		min-width: 0;
		padding: 0 1.5rem;
		background: var(--bg);
	}
	.site-brand {
		display: inline-flex;
		align-items: center;
		gap: 0.55rem;
		color: var(--text);
		text-decoration: none;
	}
	.site-brand :global(svg) {
		color: var(--accent);
	}
	.site-brand-word {
		font: 650 1.4rem/1 var(--font-body);
		font-stretch: 78%;
		letter-spacing: -0.035em;
	}
	.site-search {
		justify-content: center;
	}
	.site-search :global(.og-search-trigger) {
		width: min(100%, 26rem);
	}
	/* links on the left; the theme and GitHub buttons sit together at the right end */
	.site-links {
		display: flex;
		align-items: center;
		gap: 1.25rem;
		margin-right: auto;
	}
	.site-links a {
		color: var(--text-dim);
		font: 500 0.95rem/1 var(--font-body);
		letter-spacing: -0.01em;
		text-transform: lowercase;
		text-decoration: underline;
		text-decoration-thickness: 1px;
		text-underline-offset: 0.35em;
		text-decoration-color: color-mix(in srgb, currentColor 30%, transparent);
		transition:
			color 120ms ease,
			text-decoration-color 120ms ease;
	}
	.site-links a:hover,
	.site-links a[aria-current] {
		color: var(--text);
		text-decoration-color: var(--accent);
	}
	.site-links a[aria-current] {
		text-decoration-thickness: 2px;
	}
	.site-tools {
		gap: 0.9rem;
		padding-right: 1.25rem;
	}
	.site-gh {
		display: inline-flex;
		color: var(--text-faint);
		transition: color 120ms ease;
	}
	.site-gh:hover {
		color: var(--text);
	}
	/* a tablet: the name and search, then the links; the docs' bottom bar carries the rest */
	@media (max-width: 900px) {
		.site-nav-inner {
			grid-template-columns: auto minmax(0, 1fr) auto;
		}
		.site-cell {
			padding: 0 1rem;
		}
	}
	/* a phone: the shared bottom bar and its menu sheet carry the site, on every page */
	@media (max-width: 720px) {
		.site-nav {
			display: none;
		}
	}
</style>
