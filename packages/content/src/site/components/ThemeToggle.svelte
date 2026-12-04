<!--
@component
Light/dark toggle on the root element's `data-theme` (the theme.css contract). It shows the theme
on screen and flips to the other one. A choice that differs from the device's
`prefers-color-scheme` is set as `data-theme` and kept in localStorage under `key`; a choice that
matches the device clears both, so the page follows the device again, live. Where storage refuses,
the choice holds for the page. The button is pressed while the page is dark. Where View
Transitions exist and motion is not reduced, the flip runs inside one, and the root carries
`data-ph-switching` until it ends, so a theme can mute its own transitions under it.

Pair it with a head script that applies the stored theme before first paint, with the same key:
`{@html script((k) => { try { var t = localStorage.getItem(k); if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t); } catch (e) {} }, 'og-theme')}`
-->
<script lang="ts">
	import { scope, storage } from '@ogygia/machine';

	const DEVICE_DARK = '(prefers-color-scheme: dark)';

	let {
		key = 'og-theme',
		label = 'Dark theme'
	}: {
		/** localStorage key (default `og-theme`) — match your no-flash head script. */
		key?: string;
		/** The button's accessible name; it is pressed while the page is dark (default `Dark theme`). */
		label?: string;
	} = $props();

	let dark = $state<boolean | undefined>(undefined);

	const device_dark = () => window.matchMedia?.(DEVICE_DARK).matches ?? false;
	const shown_dark = () => {
		const forced = document.documentElement.getAttribute('data-theme');
		return forced === 'dark' || forced === 'light' ? forced === 'dark' : device_dark();
	};

	$effect(() => {
		const run = scope();
		const read = () => (dark = shown_dark());
		read();
		const media = window.matchMedia?.(DEVICE_DARK);
		if (typeof media?.addEventListener === 'function') run.on(media, 'change', read);
		run
			.watch(new MutationObserver(read))
			.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
		return () => run.close();
	});

	function toggle() {
		const root = document.documentElement;
		const flip = () => {
			const next = shown_dark() ? 'light' : 'dark';
			const follows_device = (next === 'dark') === device_dark();
			if (follows_device) root.removeAttribute('data-theme');
			else root.setAttribute('data-theme', next);
			dark = next === 'dark';
			try {
				const store = storage.local();
				if (follows_device) store?.removeItem(key);
				else store?.setItem(key, next);
				// oxlint-disable-next-line ogygia/no-silent-failures -- no storage (private mode); the theme holds for this page only
			} catch {}
		};
		const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
		const doc = document as unknown as {
			startViewTransition?: (cb: () => void) => { finished: Promise<void> };
		};
		if (doc.startViewTransition && !reduce) {
			root.setAttribute('data-ph-switching', '');
			const clear = () => root.removeAttribute('data-ph-switching');
			doc.startViewTransition(flip).finished.then(clear, clear);
		} else {
			flip();
		}
	}
</script>

<!-- Both icons render; the (scoped, self-contained) style shows the theme on screen, before hydration too. -->
<button
	type="button"
	class="og-theme-toggle"
	aria-label={label}
	aria-pressed={dark}
	title={label}
	onclick={toggle}
>
	<svg
		class="og-tt og-tt-light"
		width="16"
		height="16"
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="2"
		stroke-linecap="round"
		aria-hidden="true"
	>
		<circle cx="12" cy="12" r="4" /><path
			d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"
		/>
	</svg>
	<svg
		class="og-tt og-tt-dark"
		width="16"
		height="16"
		viewBox="0 0 24 24"
		fill="currentColor"
		aria-hidden="true"
	>
		<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
	</svg>
</button>

<style>
	@layer ogygia {
		/* Self-contained: works with OR without theme.css (colors inherit; sizing is intrinsic). */
		.og-theme-toggle {
			display: inline-flex;
			align-items: center;
			justify-content: center;
			width: 2rem;
			height: 2rem;
			padding: 0;
			border: 1px solid transparent;
			border-radius: 8px;
			background: none;
			color: inherit;
			cursor: pointer;
		}
		.og-tt {
			display: none;
		}
		:global(:root[data-theme='light']) .og-tt-light,
		:global(:root[data-theme='dark']) .og-tt-dark {
			display: inline;
		}
		@media (prefers-color-scheme: light) {
			:global(:root:not([data-theme='light'], [data-theme='dark'])) .og-tt-light {
				display: inline;
			}
		}
		@media (prefers-color-scheme: dark) {
			:global(:root:not([data-theme='light'], [data-theme='dark'])) .og-tt-dark {
				display: inline;
			}
		}
		/* @why a named part is snapshotted on its own layer, so a sticky header and the rows scrolled under it ghost over each other (test: apps/docs/e2e/theme-toggle.spec.ts › the theme switch cross-fades the page as one picture, with no named parts) */
		:global(:root[data-ph-switching] *) {
			view-transition-name: none !important;
		}
	}
</style>
