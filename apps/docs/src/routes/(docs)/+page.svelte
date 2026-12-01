<script lang="ts">
	import { Region } from 'ogygia';
	import {
		loadCode,
		visibleCode,
		lakeCode,
		serverCode,
		fragmentCode,
		livePartialCode,
		sharedObjectCode,
		contentCollectionCode,
		contentMarkdownCode,
		contentJsonCode,
		contentCustomCode,
		dimensionsCode,
		composeCode
	} from '$lib/code/snippets';
	import PageHead from '$lib/PageHead.svelte';
	import SiteFooter from '$lib/SiteFooter.svelte';
	import ShowcaseCard from '$lib/ShowcaseCard.svelte';
	import Island from '$lib/sea/Island.svelte';
	import Waves from '$lib/sea/Waves.svelte';
	import kelp from '$lib/sea/kelp-380.webp?url';
	import coral from '$lib/sea/coral-480.webp?url';
	import fan from '$lib/sea/fan-720.webp?url';
	import reef1440 from '$lib/sea/reef-1440.webp?url';
	import reef2880 from '$lib/sea/reef-2880.webp?url';
	// Each showcase demo IS a real island using the strategy it documents.
	import Counter from '$lib/demos/Counter.svelte' with { wake: 'load' };
	import IdleClock from '$lib/demos/IdleClock.svelte' with { wake: 'idle' };
	import VisibleWidget from '$lib/demos/VisibleWidget.svelte' with { wake: 'visible' };
	import MediaWidget from '$lib/demos/MediaWidget.svelte' with { wake: '(max-width: 600px)' };
	import InteractionWidget from '$lib/demos/InteractionWidget.svelte' with { wake: 'interaction' };
	// The server island runs in a frame of /demo/deferred, so ↻ can load it again for real.
	import ReplayFrame from '$lib/ReplayFrame.svelte' with { wake: 'load' };
	import FrozenCounter from '$lib/demos/FrozenCounter.svelte';
	import PartialSearch from '$lib/demos/PartialSearch.svelte' with { wake: 'load' };
	import LivePartialDemo from '$lib/demos/LivePartialDemo.svelte' with { wake: 'visible' };
	// Two separate island bundles sharing one live object passed as a prop (static [ogygia.wire]).
	import SharedAdd from '$lib/demos/SharedAdd.svelte' with { wake: 'load' };
	import SharedCount from '$lib/demos/SharedCount.svelte' with { wake: 'load' };
	import ContentPeek from '$lib/demos/ContentPeek.svelte' with { wake: 'visible' };
	import { Cart } from '$lib/demos/cart-store.svelte.js';
	import '$lib/styles/widget.css';
	import '$lib/styles/sea.css';

	// One instance, handed to both islands below.
	const cart = new Cart();
</script>

<PageHead
	home
	description="The missing layer for SvelteKit. Your pages ship as HTML, and only the components you mark get JavaScript. Server islands, lakes, held regions and content collections all work the same way, as regions."
/>

<div class="sea-home">
	<main>
		<header class="sky">
			<div class="sky-main">
				<p class="label">
					<span>SSR islands for SvelteKit</span>
					<span><span class="vh">pronounced </span>oh-jee-jee-ya</span>
				</p>
				<h1>ogygia</h1>
				<p class="tagline">The missing layer for SvelteKit.</p>
				<p class="lede">Islands. Server islands. Lakes. Web components. And more.</p>
				<div class="btns">
					<a class="btn btn--main" href="/docs/start/overview">Get started →</a>
					<a class="btn" href="/docs/start/install">Install</a>
					<a class="btn" href="https://github.com/ogygiajs/ogygia" target="_blank" rel="noreferrer"
						>GitHub ↗</a
					>
				</div>
			</div>
			<Island />
		</header>

		<div class="sheet">
			<section class="intro" aria-labelledby="story">
				<p class="label"><span>every demo is live</span></p>
				<h2 id="story">Start with one button</h2>
				<p>
					Every demo below is live, right here on this page. It starts with a single button, then
					adds one idea at a time until you have a whole site.
				</p>
			</section>

			<section class="row r1" id="mark-one-import">
				<div class="box">
					<p class="tab">client island</p>
					<h3>Mark one import</h3>
					<p>
						Add <code>wake: 'load'</code> to an import, and that component wakes up in the browser. The
						page around it stays HTML. Flip the JS switch off and only the counter stops working.
					</p>
				</div>
				<ShowcaseCard title="Client island" tag="wake: 'load'" code={loadCode}>
					{#snippet demo()}
						<Counter start={10} label="Load island" />
					{/snippet}
					{#snippet frozen()}
						<FrozenCounter start={10} note="Static HTML, JavaScript is off" />
					{/snippet}
				</ShowcaseCard>
			</section>

			<section class="row r2" id="pick-when">
				<img class="life life--kelp life--left" src={kelp} alt="" loading="lazy" decoding="async" />
				<div class="box">
					<p class="tab">schedules</p>
					<h3>Then pick when it wakes</h3>
					<p>
						<code>load</code> is only one choice. There's also <code>idle</code>,
						<code>visible</code>
						and any media query, and each component waits for its own moment. So a page that's mostly
						text stays cheap, because nothing loads before it's needed.
					</p>
				</div>
				<ShowcaseCard
					title="Schedules"
					tag="idle · visible · media · interaction"
					marker="each wakes on its own trigger"
					code={visibleCode}
					stack
				>
					{#snippet demo()}
						<div class="tiles">
							<IdleClock />
							<VisibleWidget />
							<MediaWidget />
							<InteractionWidget />
						</div>
					{/snippet}
				</ShowcaseCard>
			</section>

			<section class="row r3" id="never-wake">
				<img class="life life--fan life--right" src={fan} alt="" loading="lazy" decoding="async" />
				<div class="box">
					<p class="tab">lake</p>
					<h3>Some parts never need to wake</h3>
					<p>
						If a component renders once and never changes, mark it <code>wake: 'none'</code>. The
						server still renders it, but none of its code goes to the browser. We call that a
						<strong>lake</strong>.
					</p>
				</div>
				<ShowcaseCard title="Lake" tag="wake: 'none'" marker="frozen · 0 KB JS" code={lakeCode}>
					{#snippet demo()}
						<FrozenCounter start={42} note="SSR HTML, no client JS" />
					{/snippet}
				</ShowcaseCard>
			</section>

			<section class="turn">
				<Waves class="turn-sea" rows={4} />
				<p class="turn-line">
					That's everything the browser does. The rest of the story is the server's.
				</p>
			</section>

			<section class="row r4" id="fill-a-gap">
				<img
					class="life life--coral life--left"
					src={coral}
					alt=""
					loading="lazy"
					decoding="async"
				/>
				<div class="box">
					<p class="tab">server island</p>
					<h3>Let the server fill a gap</h3>
					<p>
						<code>render: 'deferred'</code> makes a server island. The page shows up first, then the island
						fetches its own HTML, made fresh for each visitor. It ships no code to the browser.
					</p>
				</div>
				<ShowcaseCard
					title="Server island"
					tag="render: 'deferred'"
					marker="server HTML, fetched late"
					code={serverCode}
				>
					{#snippet demo()}
						<ReplayFrame
							src="/demo/deferred"
							title="Server island demo"
							label="/demo/deferred"
							note="press ↻: the fallback shows, then fresh server HTML"
							height={150}
						/>
					{/snippet}
				</ShowcaseCard>
			</section>

			<section class="row r1" id="pick-the-component">
				<img
					class="life life--kelp life--right"
					src={kelp}
					alt=""
					loading="lazy"
					decoding="async"
				/>
				<div class="box">
					<p class="tab">held region</p>
					<h3>Let the server pick the component</h3>
					<p>
						A <strong>held region</strong> goes one step further. The server decides <em>which</em>
						component to show, signs the HTML and sends it over. The browser just paints it, and never
						has to import any of the options.
					</p>
				</div>
				<ShowcaseCard
					title="Held region"
					tag="server picks the UI"
					marker="server chooses the component"
					code={fragmentCode}
					stack
				>
					{#snippet demo()}
						<PartialSearch />
					{/snippet}
				</ShowcaseCard>
			</section>

			<section class="row r2" id="up-to-date">
				<div class="box">
					<p class="tab">live region</p>
					<h3>Keep it up to date</h3>
					<p>
						With <code>query.live</code>, the server sends fresh HTML every time it renders again,
						and the region updates in place. We call that a <strong>morph</strong>. You don't write
						any fetching or polling code.
					</p>
				</div>
				<ShowcaseCard
					title="Live region"
					tag="query.live"
					marker="server pushes HTML · morphs in place"
					code={livePartialCode}
					stack
				>
					{#snippet demo()}
						<LivePartialDemo />
					{/snippet}
				</ShowcaseCard>
			</section>

			<section class="turn turn--quiet">
				<p class="turn-line">
					So far, every region has worked alone. But two of them can share state too.
				</p>
			</section>

			<section class="row r3">
				<div class="box">
					<p class="tab">shared object</p>
					<h3>Share one object between islands</h3>
					<p>
						These are two separate islands, each with its own bundle, and both get the same live
						object as a prop. The button changes it and the counter shows it. You don't need a store
						or an event bus for this.
					</p>
				</div>
				<ShowcaseCard
					title="Shared object"
					tag="static [ogygia.wire]"
					marker="one live object · two islands"
					offMarker="server HTML · 0 KB JS"
					code={sharedObjectCode}
					stack
				>
					{#snippet demo()}
						<div class="pair">
							<SharedCount {cart} />
							<SharedAdd {cart} />
						</div>
					{/snippet}
					{#snippet frozen()}
						<div class="pair">
							<div class="widget" data-shared-count>
								<span class="widget-label">Count island</span>
								<div class="widget-row">
									<span class="widget-value">0</span>
									<span class="widget-meta">items in the shared cart</span>
								</div>
							</div>
							<div class="widget" data-shared-add>
								<span class="widget-label">Add island</span>
								<div class="widget-row">
									<button type="button" disabled>Add to cart</button>
								</div>
								<p class="widget-meta">separate bundle from the count</p>
							</div>
						</div>
					{/snippet}
				</ShowcaseCard>
			</section>

			<section class="row r4" aria-labelledby="content-story">
				<div class="box">
					<p class="tab">content</p>
					<h2 id="content-story">Your writing works the same way</h2>
					<p>
						Define a collection once with <code>content()</code>, from markdown, JSON or a CMS. You
						query it like any other remote function, and the text itself never ships to the browser.
						Whatever you render from it is a region, so it wakes on the same schedules as everything
						else. These docs are built this way.
					</p>
				</div>
				<ShowcaseCard
					title="Content collection"
					tag="@ogygia/content"
					marker="live over the wire · no bodies shipped"
					code={contentCollectionCode}
					stack
				>
					{#snippet demo()}
						<ContentPeek />
					{/snippet}
				</ShowcaseCard>
			</section>

			<section class="row r1">
				<div class="box">
					<p class="tab">one definition</p>
					<h3>Any source, the same API</h3>
					<p>
						You write one <code>content()</code> definition, and the source decides where the data comes
						from.
					</p>
				</div>
				<div class="snippets">
					<figure>
						<figcaption>
							<span>Markdown &amp; islands</span>Markdown with live components in it
						</figcaption>
						<div class="demo-code"><Region of={contentMarkdownCode} /></div>
						<a href="/docs/content/collections">Markdown &amp; Shiki →</a>
					</figure>
					<figure>
						<figcaption><span>Typed data</span>JSON through the same API</figcaption>
						<div class="demo-code"><Region of={contentJsonCode} /></div>
						<a href="/docs/content/collections">Collections →</a>
					</figure>
					<figure>
						<figcaption><span>Any source, even live</span>A CMS, an API, or a live feed</figcaption>
						<div class="demo-code"><Region of={contentCustomCode} /></div>
						<a href="/docs/content/blocks">Blocks &amp; custom sources →</a>
					</figure>
				</div>
			</section>

			<section class="row r2" aria-labelledby="live-shell-h">
				<img
					class="life life--coral life--left"
					src={coral}
					alt=""
					loading="lazy"
					decoding="async"
				/>
				<div class="box">
					<p class="tab">site kit</p>
					<h2 id="live-shell-h">Put it together and you have a site</h2>
					<p>
						Give <code>site()</code> a collection and <code>DocsShell</code> builds the rest: the
						nav from your file names, previous and next links, full-text search, versions and
						translations,
						<code>sitemap.xml</code> and <code>llms.txt</code>. The frame is live. Search it (press
						<kbd>/</kbd>), switch the version or the language, or restyle it. This whole site runs
						on the same thing.
					</p>
				</div>
				<figure class="frame">
					<div class="frame-bar">
						<span>ogygia playground · DocsShell</span>
						<a href="/playground/getting-started/installation" target="_blank" rel="noreferrer"
							>Open in full ↗</a
						>
					</div>
					<iframe
						src="/playground/getting-started/installation"
						title="ogygia playground, DocsShell running live"
						loading="lazy"
					></iframe>
				</figure>
			</section>

			<section class="row r3" aria-labelledby="blocks-story">
				<img class="life life--fan life--right" src={fan} alt="" loading="lazy" decoding="async" />
				<div class="box">
					<p class="tab">your own shell</p>
					<h2 id="blocks-story">Or build your own from the parts</h2>
					<p>
						<code>DocsShell</code> is just one way to put the public parts together. You can keep it
						and swap out a single region, or start from <code>Frame</code> and build your own shell.
						Versions and translations come from one small primitive too, called
						<code>dimensions</code>.
					</p>
					<p>
						To try it, run <code>npx ogygia site init</code>. It gives you everything, and you
						delete what you don't need.
					</p>
				</div>
				<div class="snippets">
					<figure>
						<figcaption>
							<span>Dimensions</span>Versions and languages, from one primitive
						</figcaption>
						<p>
							Remember the V2 and EN switchers you just tried? You declare the axes and return one
							outline for each combination. The URLs, the switchers and the fallback for pages that
							aren't translated yet all come with it.
						</p>
						<div class="demo-code"><Region of={dimensionsCode} /></div>
						<a href="/docs/content/sites/dimensions">Dimensions →</a>
					</figure>
					<figure>
						<figcaption><span>Composition</span>Swap a region, or the whole shell</figcaption>
						<p>
							Every region of the shell is a snippet prop. Leave it out to get the built-in one,
							pass a snippet to replace it, or pass <code>null</code> to remove it. And if you'd
							rather start from nothing, <code>Frame</code> is the same shell with none of the choices
							made.
						</p>
						<div class="demo-code"><Region of={composeCode} /></div>
						<a href="/docs/content/sites/shell">Shells →</a>
					</figure>
					<figure>
						<figcaption><span>The bricks</span>Every part imports on its own</figcaption>
						<p>
							<code>Sidebar</code>, <code>OnThisPage</code>, <code>Search</code>,
							<code>Switcher</code>, <code>Pager</code>, <code>ThemeToggle</code>, <code>Doc</code>,
							<code>TabGroup</code>. You only pay for the ones you import, and their CSS ships only
							when you do.
						</p>
						<a href="/docs/content/sites/shell">Components →</a>
					</figure>
				</div>
			</section>

			<section class="row r4" aria-labelledby="applayer">
				<div class="box">
					<p class="tab">the app layer</p>
					<h2 id="applayer">And it still feels like an app</h2>
					<p>
						All of that is what you see. Underneath, ogygia makes the page fast too. It prerenders
						the shell, fetches the server islands in one batch, and moves between pages like a
						single-page app, without any extra client code from you.
					</p>
				</div>
				<ol class="notes">
					<li>
						<h3>Serve the shell from the CDN</h3>
						<p>
							With partial prerendering, the shell is a static file on the CDN, and the server
							islands are fetched fresh for each visitor. There's a demo where you reload one page
							and it shows two different times.
							<a href="/docs/app/spa-router#ppr">Partial prerendering →</a>
						</p>
					</li>
					<li>
						<h3>One request per navigation</h3>
						<p>
							When you move to a new page, the SPA router fetches all of its server islands in one
							request. Each one arrives as soon as it's ready, and none of them waits on another.
							<a href="/docs/app/spa-router#single-flight">Single-flight navigation →</a>
						</p>
					</li>
					<li>
						<h3>Change data and repaint in one trip</h3>
						<p>
							A command sends back the updated region in the same response, so the region on the
							page updates without a second fetch.
							<a href="/docs/regions/live-regions#repaint-after-command"
								>Repaint after a command →</a
							>
						</p>
					</li>
					<li>
						<h3>Prerender the next page on hover</h3>
						<p>
							While you hover a link, the browser's Speculation Rules load the next page in a hidden
							tab, so the click feels instant.
							<a href="/docs/app/spa-router#speculate">Speculation →</a>
						</p>
					</li>
				</ol>
			</section>

			<img
				class="reef"
				src={reef1440}
				srcset="{reef1440} 1440w, {reef2880} 2880w"
				sizes="100vw"
				width="1440"
				height="180"
				alt=""
				loading="lazy"
				decoding="async"
			/>

			<section class="row r1 floor" aria-labelledby="start-here">
				<div class="box">
					<p class="tab">the sea floor<span class="dep">start here</span></p>
					<h2 id="start-here">Start here</h2>
					<p>
						The full guide lives in the docs, split by topic, with live demos on every page. Pick a
						place to start.
					</p>
				</div>
				<ul class="tracks">
					<li><a href="/docs/start/overview"><span>Start</span>The model, install, adoption</a></li>
					<li>
						<a href="/docs/regions/client-islands"
							><span>Islands</span>Client &amp; server islands, lakes, portable bindings</a
						>
					</li>
					<li>
						<a href="/docs/data-state/remote-functions"
							><span>App</span>Remote functions, the SPA router, plugin config</a
						>
					</li>
					<li>
						<a href="/docs/content/collections"
							><span>Content</span>Collections, markdown, and site() for outlines, shells and search</a
						>
					</li>
					<li>
						<a href="/docs/reference/constraints"><span>Reference</span>Constraints and patterns</a>
					</li>
				</ul>
			</section>
		</div>
	</main>

	<Waves class="foot-sea" />

	<SiteFooter meta="ogygia · MIT · named for Calypso's island">
		{#snippet links()}
			<span class="credit">Built with ogygia by <a href="https://puruvj.dev">puruvj.dev</a></span>
			<a href="https://github.com/ogygiajs/ogygia" target="_blank" rel="noreferrer">GitHub</a>
			<a href="https://www.npmjs.com/package/ogygia" target="_blank" rel="noreferrer">npm</a>
			<a href="/tests">Tests</a>
		{/snippet}
	</SiteFooter>
</div>
