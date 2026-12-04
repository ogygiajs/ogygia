<script lang="ts">
	/**
	 * The homepage's island: the sea, the sand and the trunk as one picture, and the palm's fronds
	 * laid over it one by one (scripts/sea-art.ts bakes them all), so each frond can sway on its own
	 * in the breeze. Its pieces wait for each other: a small inline script holds the shown look back
	 * until every one of its pictures is in, then it fades in whole. Without script it shows at once.
	 */
	import * as ogygia from 'ogygia';
	import palm from './palm.json';

	const files = import.meta.glob<string>('./*.webp', {
		eager: true,
		query: '?url',
		import: 'default'
	});
	/** A frond's file name ends in its width, which the script picks; an island's names its own. */
	const url = (prefix: string) => {
		const key = Object.keys(files).find(
			(k) => /^[-.]/.test(k.slice(prefix.length + 2)) && k.startsWith(`./${prefix}`)
		);
		if (!key) throw new Error(`sea art missing: ${prefix} (run pnpm --filter docs sea-art)`);
		return files[key];
	};
	const looks = ['light', 'dark'] as const;
	const pair = (prefix: string) => `${url(`${prefix}-1440`)} 1x, ${url(`${prefix}-2880`)} 2x`;

	const together = ogygia.script(() => {
		const isle = document.currentScript?.previousElementSibling as HTMLElement | null;
		if (!isle) return;
		const look = [...isle.children].find((l) => getComputedStyle(l).display !== 'none');
		if (!look) return;
		isle.classList.add('waiting');
		const waits: Promise<void>[] = [...look.querySelectorAll('img')].map((i) => i.decode());
		for (const el of look.querySelectorAll<HTMLElement>('[data-srcset]')) {
			const i = new Image();
			i.srcset = el.dataset.srcset ?? '';
			waits.push(i.decode());
		}
		const show = () => isle.classList.remove('waiting');
		void Promise.allSettled(waits).then(show);
		setTimeout(show, 4000);
	});

	const ask_early = ogygia.script(
		(light: string, dark: string) => {
			const forced = document.documentElement.getAttribute('data-theme');
			const dark_on =
				forced === 'dark' ||
				(forced !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
			const i = new Image();
			i.srcset = dark_on ? dark : light;
		},
		pair('ocean-light'),
		pair('ocean-dark')
	);
</script>

<svelte:head>{@html ask_early}</svelte:head>

<div
	class="isle"
	aria-hidden="true"
	style="--ratio:{palm.ratio};--crown:{palm.crown.x}% {palm.crown.y}%;--sea:{palm.sea}%"
>
	{#each looks as look (look)}
		<div class="look {look}">
			<div
				class="sea"
				data-srcset={pair(`ocean-${look}`)}
				style="--ocean:image-set(url({url(`ocean-${look}-1440`)}) 1x, url({url(
					`ocean-${look}-2880`
				)}) 2x)"
			>
				{#if look === 'dark'}<div class="glint"></div>{/if}
			</div>
			{#if look === 'dark'}
				<div
					class="moon"
					data-srcset="{url('moon-160')} 1x, {url('moon-320')} 2x"
					style="--moon:image-set(url({url('moon-160')}) 1x, url({url('moon-320')}) 2x)"
				></div>
			{/if}
			<img
				class="base"
				src={url(`island-${look}-1440`)}
				srcset="{url(`island-${look}-1440`)} 1440w, {url(`island-${look}-2880`)} 2880w"
				sizes="(max-width: 760px) 1000px, 100vw"
				alt=""
				fetchpriority="high"
			/>
			<div class="crown">
				{#each palm.fronds as f, i (i)}
					<span
						class="frond"
						style="left:{f.left}%;top:{f.top}%;width:{f.width}%;height:{f.height}%;--o:{f.ox}% {f.oy}%;--i:{i}"
					>
						<span class="gust"
							><img src={url(`frond-${i}-${look}`)} alt="" loading="lazy" decoding="async" /></span
						>
					</span>
				{/each}
			</div>
		</div>
	{/each}
</div>
{@html together}

<style>
	.isle {
		position: relative;
		width: max(100%, 1000px);
		margin-left: min(0px, calc(100% - 1000px));
		aspect-ratio: var(--ratio);
		pointer-events: none;
	}
	.look,
	.crown {
		position: absolute;
		inset: 0;
	}
	.isle:global(.waiting) .look {
		opacity: 0;
	}
	@media (prefers-reduced-motion: no-preference) {
		.look {
			transition: opacity 0.7s ease-out;
		}
	}
	.base {
		position: relative;
		display: block;
		width: 100%;
		height: 100%;
	}
	/* the sea, under the sand and the palm */
	.sea {
		position: absolute;
		inset: var(--sea) 0 0 0;
		overflow: hidden;
	}
	/* @why a background is fetched as soon as styles apply and only when its look is shown, where a lazy image waits for the first paint in Firefox and Safari and an eager one is fetched for both looks (test: apps/docs/e2e/home-sea-load.spec.ts › on a dark device, the sea is asked for before the page first paints, and the other theme's sea is never fetched) */
	.sea {
		background: var(--ocean) center / 100% 100% no-repeat;
	}

	/* the night: a full moon up and to the left of the palm, where the art's light comes from, and
	   its light laid on the swells beneath it, widening toward the viewer */
	.moon {
		position: absolute;
		left: 70%;
		top: -60%;
		width: 5.4%;
		aspect-ratio: 1;
		translate: -50% 0;
		background: var(--moon) center / contain no-repeat;
	}
	.moon::before {
		content: '';
		position: absolute;
		inset: -140%;
		z-index: -1;
		background: radial-gradient(
			circle,
			rgb(224 255 242 / 0.14),
			rgb(224 255 242 / 0.05) 30%,
			transparent 62%
		);
	}
	.glint {
		position: absolute;
		inset: 0;
		background: radial-gradient(
			ellipse 11% 140% at 70% 0%,
			rgb(238 255 244 / 0.42),
			rgb(238 255 244 / 0.14) 45%,
			transparent 75%
		);
		mask: var(--ocean) center / 100% 100% no-repeat;
		mix-blend-mode: screen;
	}
	/* a tablet or a phone has no open sky beside the words: the moon sits low, in the picture's own sky */
	@media (max-width: 1000px) {
		.moon {
			top: 8%;
		}
	}
	/* the theme picks one look: dark unless the page is light (app.css has the same three cases) */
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

	.frond,
	.gust {
		position: absolute;
		inset: auto;
		transform-origin: var(--o);
	}
	.frond {
		display: block;
	}
	.gust {
		inset: 0;
		display: block;
	}
	.gust img {
		display: block;
		width: 100%;
		height: 100%;
		transform-origin: var(--o);
	}

	/* The breeze. A sea breeze from the left: every frond leans a little with it, never against it.
	   Three motions, each on its own element and its own clock, with periods that never line up, so
	   the sway never repeats the same way twice: the whole crown leans in slow gusts, each frond
	   sways, and each frond's tip flutters. Only `rotate`, so it all runs off the main thread. */
	@media (prefers-reduced-motion: no-preference) {
		.crown {
			transform-origin: var(--crown);
			animation: gust 11.3s cubic-bezier(0.45, 0, 0.3, 1) infinite;
		}
		.frond {
			animation: sway calc(4.1s + var(--i) * 0.53s) ease-in-out calc(var(--i) * -1.7s) infinite
				alternate;
		}
		.gust {
			animation: flutter calc(1.3s + var(--i) * 0.29s) ease-in-out calc(var(--i) * -0.6s) infinite
				alternate;
		}
		.gust img {
			animation: flick calc(0.7s + var(--i) * 0.13s) ease-in-out calc(var(--i) * -0.3s) infinite
				alternate;
		}
	}
	@keyframes gust {
		0%,
		100% {
			rotate: 0deg;
		}
		14% {
			rotate: 0.5deg;
		}
		22% {
			rotate: 0.2deg;
		}
		47% {
			rotate: 1.1deg;
		}
		58% {
			rotate: 0.6deg;
		}
		71% {
			rotate: 0.9deg;
		}
	}
	@keyframes sway {
		from {
			rotate: -0.7deg;
		}
		to {
			rotate: 1.6deg;
		}
	}
	@keyframes flutter {
		from {
			rotate: -0.5deg;
		}
		to {
			rotate: 0.6deg;
		}
	}
	@keyframes flick {
		from {
			rotate: -0.25deg;
		}
		to {
			rotate: 0.3deg;
		}
	}
</style>
