# @ogygia/core

## 0.20.0

### Minor Changes

- [#3135](https://github.com/ogygiajs/ogygia/pull/3135) [`d7e3edd`](https://github.com/ogygiajs/ogygia/commit/d7e3edddd3dc36905c3f5d1c53c1c9338ed4456b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Core mints the browser id `og-vid` only when a plugin asks and the consent cookie `vid.requires` names is present, and `vidLine()` from `ogygia/edge-cookie` writes the same line in an edge function.

- [#2792](https://github.com/ogygiajs/ogygia/pull/2792) [`0a7f54e`](https://github.com/ogygiajs/ogygia/commit/0a7f54e241e874656f02197c527bb80a316e1c6a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A CDN can cache a server island whose preset sets `public: 'same-for-every-visitor'` and `sMaxAge`; it renders as a logged-out visitor.

- [#3135](https://github.com/ogygiajs/ogygia/pull/3135) [`d7e3edd`](https://github.com/ogygiajs/ogygia/commit/d7e3edddd3dc36905c3f5d1c53c1c9338ed4456b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `readable()`, `READ` and `Readable` in `ogygia/server` give one shape to a value read for a request, such as a flag, so a router gate, a page slot or `mount()` takes any of them.

- [#3135](https://github.com/ogygiajs/ogygia/pull/3135) [`d7e3edd`](https://github.com/ogygiajs/ogygia/commit/d7e3edddd3dc36905c3f5d1c53c1c9338ed4456b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - For plugin authors, `reads.visitor(input)` becomes `reads.vary(name, value?)`; call `reads.vary(input)` where you called `reads.visitor(input)`, and find each vary a render read, with its value, in `reads.varies`.

- [#2381](https://github.com/ogygiajs/ogygia/pull/2381) [`b654a13`](https://github.com/ogygiajs/ogygia/commit/b654a1375998b52d64829987ffa0f82c0f16d322) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Every `regionMount` now gets exactly one `regionUnmount` with the same entry, also when a region's wake fails, its later render throws, or it leaves while waking, so devtools reports what a failed region left behind.

- [#3135](https://github.com/ogygiajs/ogygia/pull/3135) [`d7e3edd`](https://github.com/ogygiajs/ogygia/commit/d7e3edddd3dc36905c3f5d1c53c1c9338ed4456b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `ogygia.handle()` takes the opt-in request model options `visitor` (read with `visitor(event)`), `vary`, `vid` and `postrender`, and an app that passes none of them gets every answer byte for byte as before.

- [#3135](https://github.com/ogygiajs/ogygia/pull/3135) [`d7e3edd`](https://github.com/ogygiajs/ogygia/commit/d7e3edddd3dc36905c3f5d1c53c1c9338ed4456b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Reading a Kit page's `config` key that nothing claimed now warns `route_config_key_unclaimed` once per key; to fix it, claim the key with `b.routeConfig(key)` in your plugin's `build`, or add the package that owns it to your `dependencies`.

- [#3135](https://github.com/ogygiajs/ogygia/pull/3135) [`d7e3edd`](https://github.com/ogygiajs/ogygia/commit/d7e3edddd3dc36905c3f5d1c53c1c9338ed4456b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A vary owner's carrier can say `same` (one value for every request), and the verdict then keeps the app's `cache-control` or the page store's grant, capped at the vary's `changesAt`.

- [#3135](https://github.com/ogygiajs/ogygia/pull/3135) [`d7e3edd`](https://github.com/ogygiajs/ogygia/commit/d7e3edddd3dc36905c3f5d1c53c1c9338ed4456b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `facts.cut` names a streamed answer that did not close whole (`stream_left` when the visitor left, `stream_card` when an error card went out), so no store keeps it.

- [#3135](https://github.com/ogygiajs/ogygia/pull/3135) [`d7e3edd`](https://github.com/ogygiajs/ogygia/commit/d7e3edddd3dc36905c3f5d1c53c1c9338ed4456b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Caches keep renders per vary values in one vary store (`app.stores`), so a server island with a `maxAge` that read a listed cookie is kept once per value, and a remote `query` call is a resource of its own.

- [#3135](https://github.com/ogygiajs/ogygia/pull/3135) [`d7e3edd`](https://github.com/ogygiajs/ogygia/commit/d7e3edddd3dc36905c3f5d1c53c1c9338ed4456b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - With the request model on, core alone writes `cache-control` from what the render read, so a page that read a visitor's cookie stays private unless the edge caches by that value (plugins set `facts.grant` instead).

- [#3135](https://github.com/ogygiajs/ogygia/pull/3135) [`d7e3edd`](https://github.com/ogygiajs/ogygia/commit/d7e3edddd3dc36905c3f5d1c53c1c9338ed4456b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A plugin's `b.views()` makes the runtime send a view id as `x-ogygia-view`, and core tells each vary owner's `viewed` which answers a visitor saw, edge hits from CDN logs included.

### Patch Changes

- [#3331](https://github.com/ogygiajs/ogygia/pull/3331) [`df0ed4e`](https://github.com/ogygiajs/ogygia/commit/df0ed4e5d433121095ebb99f2eaf5ef628de1b79) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A navigation claims an island file's late stylesheet only while a region on the page runs that file, so a kept region keeps its own late sheet and never takes another file's.

- [#3080](https://github.com/ogygiajs/ogygia/pull/3080) [`23d0a2f`](https://github.com/ogygiajs/ogygia/commit/23d0a2fd62f42981c8db8356c623dfac3b359837) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Island files claim their stylesheets by the URLs their build lists, so islands loading at once keep only their own sheets and a shared, already-loaded sheet stays; a list in another shape warns `island_sheets_unread`.

- [#3389](https://github.com/ogygiajs/ogygia/pull/3389) [`116ff5a`](https://github.com/ogygiajs/ogygia/commit/116ff5aad5842bc2724d40118a05a1dcafbb0c8e) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region's stylesheet is no longer taken for an alternate stylesheet of the same URL in the head, which does not apply, so the region keeps its styles.

- [#3314](https://github.com/ogygiajs/ogygia/pull/3314) [`52be97d`](https://github.com/ogygiajs/ogygia/commit/52be97d484b9bd6423f1c53bc32b843bee509a95) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In dev, a `remount="cache"` or `remount="swr"` lake whose kept copy lost a closed declarative shadow root now warns `closed_shadow_root_lost` once at each remount, instead of showing the bare host silently.

- [#2780](https://github.com/ogygiajs/ogygia/pull/2780) [`8da911c`](https://github.com/ogygiajs/ogygia/commit/8da911cf05e1819aaa665ad807c55e8722933e9d) Thanks [@PuruVJ](https://github.com/PuruVJ)! - On SvelteKit 3, a cookie set with no options (`cookies.set(name, value)`) is now carried on an answer built outside `resolve`, instead of throwing a `TypeError`.

- [#2858](https://github.com/ogygiajs/ogygia/pull/2858) [`5cda1a1`](https://github.com/ogygiajs/ogygia/commit/5cda1a108c72a660e39b5272cd7872f95b7e49be) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Each island's code download now starts in its own task, so a page with many `load` or on-screen regions no longer runs every island's start-up in one long task.

- [#2862](https://github.com/ogygiajs/ogygia/pull/2862) [`51f8c52`](https://github.com/ogygiajs/ogygia/commit/51f8c52c54ff7eb2c7b3d14deb35f44547d8ff60) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Island downloads that start together now queue their per-task steps at once, so on browsers without `scheduler.yield` a slow island mount no longer delays later downloads.

- [#3116](https://github.com/ogygiajs/ogygia/pull/3116) [`1e990e2`](https://github.com/ogygiajs/ogygia/commit/1e990e2c09a5068c241c218eef1de02108800057) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region answer dropped before it paints, because a newer one painted first, its hole moved, or its region left, no longer adds its page facts to `page.data`.

- [#2969](https://github.com/ogygiajs/ogygia/pull/2969) [`8733992`](https://github.com/ogygiajs/ogygia/commit/87339922072c53d6847542f3c6945c4387092ac6) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An element that orders its own children no longer leaves an earlier item behind when two old items share a key.

- [#3416](https://github.com/ogygiajs/ogygia/pull/3416) [`cd03201`](https://github.com/ogygiajs/ogygia/commit/cd03201e377326e0adfbf5cc6a6a836477375cd6) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An empty region waiting on a visible wake no longer keeps an inline box after its wake fails, and one holding only silent elements such as style or script still gets a box to wake.

- [#2811](https://github.com/ogygiajs/ogygia/pull/2811) [`af767f4`](https://github.com/ogygiajs/ogygia/commit/af767f4c8a67454d4a59a2a93a3f3ac8749719c3) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A `beforeNavigate` guard that cancels a Back or Forward now steps the browser back, so the address bar and history match the page on screen instead of being one entry off.

- [#2788](https://github.com/ogygiajs/ogygia/pull/2788) [`6630ddc`](https://github.com/ogygiajs/ogygia/commit/6630ddc97b24da56e778caceddaee898cab81f80) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A held region whose code failed to load while offline now wakes when the connection returns, as an island does, instead of keeping inert server HTML until a reload.

- [#3298](https://github.com/ogygiajs/ogygia/pull/3298) [`3c3ba01`](https://github.com/ogygiajs/ogygia/commit/3c3ba0102903ff3c3ec636703f61c4a8c90cfa2d) Thanks [@PuruVJ](https://github.com/PuruVJ)! - On SvelteKit 3, a public server island's render can call `cookies.parse`, which reads nothing of the visitor's and so keeps the hole shareable.

- [#3135](https://github.com/ogygiajs/ogygia/pull/3135) [`d7e3edd`](https://github.com/ogygiajs/ogygia/commit/d7e3edddd3dc36905c3f5d1c53c1c9338ed4456b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A cookie a server island sets with `event.cookies.set` now reaches its answer and keeps that render out of every cache, and one set in a batch throws `cookie_after_answer`.

- [#3072](https://github.com/ogygiajs/ogygia/pull/3072) [`cac5db3`](https://github.com/ogygiajs/ogygia/commit/cac5db3ec61634801238adee70532568a98652fa) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole put back on the page with an answer for an old address, whose new address errs, asks again at the page's next try instead of staying `retrying` for good.

- [#3050](https://github.com/ogygiajs/ogygia/pull/3050) [`df6286f`](https://github.com/ogygiajs/ogygia/commit/df6286fb6d0c3bb6dfd0b8292ae1617e9fc13d3e) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A server island whose refetch fails or is refused while an answer for its address is up keeps it and rests without a failed mark, `holeFailed` or production warning, and a re-minted one retries its new address.

- [#3060](https://github.com/ogygiajs/ogygia/pull/3060) [`70a090c`](https://github.com/ogygiajs/ogygia/commit/70a090c644f1ceed1135ea786cb1f73609111ee3) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A late answer for an address a re-minted hole has left no longer paints or tells `holeAnswered`, and no longer stops the retry at its new address.

- [#3440](https://github.com/ogygiajs/ogygia/pull/3440) [`441d6ba`](https://github.com/ogygiajs/ogygia/commit/441d6bad104bf704e4ee9b7e8fb392523dedf4ca) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `derive_id_salt` (`@ogygia/core/contract`) throws on a blank secret instead of returning the one salt every app would share; a build with a blank `OGYGIA_SECRET` still counts it as unset.

- [#3079](https://github.com/ogygiajs/ogygia/pull/3079) [`4c14356`](https://github.com/ogygiajs/ogygia/commit/4c1435627aa50337411b4a7974e391ea43cbd178) Thanks [@PuruVJ](https://github.com/PuruVJ)! - After a deploy, an island whose kept map names a file a later deploy took reads the map again and wakes, and one island letting a stale map go no longer ends another island's read of it.

- [#2969](https://github.com/ogygiajs/ogygia/pull/2969) [`8733992`](https://github.com/ogygiajs/ogygia/commit/87339922072c53d6847542f3c6945c4387092ac6) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region whose keyed list is reordered now moves only the items that changed place, so a focused field keeps focus, and an iframe does not reload where the browser has `moveBefore`.

- [#3132](https://github.com/ogygiajs/ogygia/pull/3132) [`c45dc07`](https://github.com/ogygiajs/ogygia/commit/c45dc0772556cdc2eff030fb2d42d7f4022434bc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A `remount="swr"` or `remount="cache"` lake's kept copy is now always server HTML, its first markup or its refresh's answer with its holes' answers filled in, so a remount after an island inside it woke no longer fails to hydrate.

- [#3111](https://github.com/ogygiajs/ogygia/pull/3111) [`bcd14c5`](https://github.com/ogygiajs/ogygia/commit/bcd14c51c449b716c06c97a31e172b36480ca682) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A remounted `remount="swr"` lake whose refresh fails, offline or while it retries, now wakes the islands in its kept copy at once instead of when the network returns or the tries run out.

- [#3314](https://github.com/ogygiajs/ogygia/pull/3314) [`52be97d`](https://github.com/ogygiajs/ogygia/commit/52be97d484b9bd6423f1c53bc32b843bee509a95) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A `remount="cache"` or `remount="swr"` lake's kept copy now keeps the open declarative shadow roots of its server HTML, so a remounted lake no longer shows their hosts empty.

- [#3101](https://github.com/ogygiajs/ogygia/pull/3101) [`2bcb25c`](https://github.com/ogygiajs/ogygia/commit/2bcb25cd6fe3da45882284fa68997a6d7885508e) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A remounted lake whose refresh answers `keepFallback()`, or whose endpoint is off the page's origin, now settles on the copy it shows, so the islands inside it wake.

- [#2803](https://github.com/ogygiajs/ogygia/pull/2803) [`f395962`](https://github.com/ogygiajs/ogygia/commit/f3959628027ddd53f2a4a71db5750882897017de) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A cookie that a sub-request the app answered sets after a hook-served answer has gone out now rejects that `event.fetch` with `cookie_after_answer`, as a late `cookies.set` throws, instead of being dropped without a word.

- [#3135](https://github.com/ogygiajs/ogygia/pull/3135) [`d7e3edd`](https://github.com/ogygiajs/ogygia/commit/d7e3edddd3dc36905c3f5d1c53c1c9338ed4456b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page store take-back that outlives its render's ticket keeps its page out of hits until the store answers it, so a GET after a clear is never served the page from before it.

- [#3139](https://github.com/ogygiajs/ogygia/pull/3139) [`9ec6da8`](https://github.com/ogygiajs/ogygia/commit/9ec6da8c5a5c15016440399088626a34750cedd7) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A layout hole whose answer waits for its sheet across a navigation keeps that sheet, paints as its download ends instead of at the 5 s cap, and brings its page facts to the next page.

- [#2858](https://github.com/ogygiajs/ogygia/pull/2858) [`5cda1a1`](https://github.com/ogygiajs/ogygia/commit/5cda1a108c72a660e39b5272cd7872f95b7e49be) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region that leaves the page while its answer waits for a download slot no longer sends the request.

- [#2381](https://github.com/ogygiajs/ogygia/pull/2381) [`b654a13`](https://github.com/ogygiajs/ogygia/commit/b654a1375998b52d64829987ffa0f82c0f16d322) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region whose first `$effect`, `onMount` or later render takes its own region off the page and then throws now says `island_hydrate_failed` or `region_rerender_failed` once, instead of nothing.

- [#3385](https://github.com/ogygiajs/ogygia/pull/3385) [`8d567c8`](https://github.com/ogygiajs/ogygia/commit/8d567c8efc1869993ba63af37ae255d1ec921a61) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The empty-region style no longer gives an empty nested region waiting on a visible wake an inline box for its whole life: a nested region wakes with its parent.

- [#3203](https://github.com/ogygiajs/ogygia/pull/3203) [`79d0369`](https://github.com/ogygiajs/ogygia/commit/79d03697d4f225c10468b3377243b2e14ffe37b8) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page lookup already waiting in line misses at once when every page load place becomes stuck, as a new lookup does, instead of waiting out its own 5 s.

- [#3441](https://github.com/ogygiajs/ogygia/pull/3441) [`9fa3077`](https://github.com/ogygiajs/ogygia/commit/9fa30770308cd4d22b0a5802aa0603e3c82adfab) Thanks [@PuruVJ](https://github.com/PuruVJ)! - With Kit's `inlineStyleThreshold` on, a region whose stylesheet Kit inlined keeps its styles after a client navigation, and a hole that needs such a sheet paints without a 5-second wait.

- [#3135](https://github.com/ogygiajs/ogygia/pull/3135) [`d7e3edd`](https://github.com/ogygiajs/ogygia/commit/d7e3edddd3dc36905c3f5d1c53c1c9338ed4456b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An answer that read a per-visitor vary, such as a forced flag variant, is now private even when the app set `public, s-maxage`, with `max-age=0` unless the app itself said `private`.

- [#3384](https://github.com/ogygiajs/ogygia/pull/3384) [`5b7b445`](https://github.com/ogygiajs/ogygia/commit/5b7b4457e1ac392ced191363243404855c1915bf) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A failed hydrate's put-back carries what the visitor typed by the server field's type, so a component that changed the field's type before it threw no longer drops the text.

- [#2928](https://github.com/ogygiajs/ogygia/pull/2928) [`7112813`](https://github.com/ogygiajs/ogygia/commit/71128138e1102b6851f6ceb858cb483cb30da36e) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A radio group split over two regions now keeps the visitor's saved pick, whichever region wakes first.

- [#3135](https://github.com/ogygiajs/ogygia/pull/3135) [`d7e3edd`](https://github.com/ogygiajs/ogygia/commit/d7e3edddd3dc36905c3f5d1c53c1c9338ed4456b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Two copies of core loaded in one process (a plugin's build beside the app's source) share one read trace, so a render's reads are never lost and a hole that read a visitor's cookie is never kept for everyone.

- [#3299](https://github.com/ogygiajs/ogygia/pull/3299) [`eb84fcb`](https://github.com/ogygiajs/ogygia/commit/eb84fcb07287adb78efbdcc798dbaeae5e96d4fd) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `<Region>` holds no `{@const}` tag, so an app on Svelte 5.63 or later gets no `const_tag_deprecated` warning from it.

- [#2908](https://github.com/ogygiajs/ogygia/pull/2908) [`e1fc540`](https://github.com/ogygiajs/ogygia/commit/e1fc5408f9c40e6739d5aa696faa82361b9ad106) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `cached_render` now reports `none`, not `miss`, for a render too heavy for the render cache to keep, so the profiler no longer shows it as a miss that will hit next time.

- [#2881](https://github.com/ogygiajs/ogygia/pull/2881) [`1a35aca`](https://github.com/ogygiajs/ogygia/commit/1a35aca3a4032e6f915bd77ed827ff38f4ecd49d) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Back onto a page's own entry, after the app wrote that page's address over the next entry and a link to a missing fragment, shows that page instead of leaving the old one on screen ([#2444](https://github.com/ogygiajs/ogygia/issues/2444)).

- [#2888](https://github.com/ogygiajs/ogygia/pull/2888) [`a160b0a`](https://github.com/ogygiajs/ogygia/commit/a160b0a61728747aa9122861c417e59fe6583bac) Thanks [@PuruVJ](https://github.com/PuruVJ)! - After a guard cancels a Back or Forward, the router's own step back carries its mark, so quick Backs and Forwards never get it judged as the visitor's or ask the guard about it.

- [#3390](https://github.com/ogygiajs/ogygia/pull/3390) [`aed0672`](https://github.com/ogygiajs/ogygia/commit/aed06725ced36d99d639c38be01663caae2637b6) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The SPA router lets go of its record of each history entry a push after a Back drops, so a long session no longer keeps one per entry it ever visited.

- [#3359](https://github.com/ogygiajs/ogygia/pull/3359) [`fde0937`](https://github.com/ogygiajs/ogygia/commit/fde09370d82a6d4787cba736e5e502ae22fe7554) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A server that loads the HTML sink no longer starts the page's download record, a resource-timing observer that heard every fetch the server made.

- [#2896](https://github.com/ogygiajs/ogygia/pull/2896) [`b127152`](https://github.com/ogygiajs/ogygia/commit/b127152d2c895ca5366e33d1ad88d101517e3dd8) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A soft refresh that cannot merge its answer now waits for a click navigation in flight instead of reloading over it, and says `soft_refresh_failed` when the browser takes that navigation over.

- [#2381](https://github.com/ogygiajs/ogygia/pull/2381) [`b654a13`](https://github.com/ogygiajs/ogygia/commit/b654a1375998b52d64829987ffa0f82c0f16d322) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region that leaves the page while its island fails now names the island's own entry in `island_hydrate_failed`; before, it named whatever entry the region held by then.

- [#2381](https://github.com/ogygiajs/ogygia/pull/2381) [`b654a13`](https://github.com/ogygiajs/ogygia/commit/b654a1375998b52d64829987ffa0f82c0f16d322) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region's module that throws as it loads after the region left the page now says its failure (`island_hydrate_failed`); before, it was dropped without a word.

- [#2381](https://github.com/ogygiajs/ogygia/pull/2381) [`b654a13`](https://github.com/ogygiajs/ogygia/commit/b654a1375998b52d64829987ffa0f82c0f16d322) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region whose component takes the region off the page and then throws as it mounts now says its failure (`island_hydrate_failed`); before, the throw was dropped without a word.

- [#3241](https://github.com/ogygiajs/ogygia/pull/3241) [`1b62571`](https://github.com/ogygiajs/ogygia/commit/1b62571c51dcaa06af2bcc2c5f0ce32f666d754c) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A vary store evict the backend refused, or didn't finish in time (its evict marks included), no longer leaves this server serving the pages from before it, and no longer holds the resource so later renders go unstored.

- [#3135](https://github.com/ogygiajs/ogygia/pull/3135) [`d7e3edd`](https://github.com/ogygiajs/ogygia/commit/d7e3edddd3dc36905c3f5d1c53c1c9338ed4456b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - With `vid.requires`, an `og-vid` sent without that consent is ignored, so hashed flags read control, and the response an owner asked for the id on deletes the cookie.

- [#3387](https://github.com/ogygiajs/ogygia/pull/3387) [`8147a06`](https://github.com/ogygiajs/ogygia/commit/8147a06f2429e41e329a723aae30baf0cfdb1c94) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region waiting on a visible wake whose viewport watch joins one that already placed it now hears its content change, so its blank mark stays right.

- [#3311](https://github.com/ogygiajs/ogygia/pull/3311) [`024ad96`](https://github.com/ogygiajs/ogygia/commit/024ad96009c40dca19c5858fc247eba3598e91b0) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An evict whose backend call fails or times out still purges the edges, tells the bus and the regions, and thaws the peers, and a path or prefix evict naming no page purges by its tags.

- [#3074](https://github.com/ogygiajs/ogygia/pull/3074) [`2d851b5`](https://github.com/ogygiajs/ogygia/commit/2d851b5d25dd926ef6fb5408c2cfbb6e47609726) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A held region switched to another address now listens only at the new address, so a refresh of the old one no longer paints over it.

- [#3318](https://github.com/ogygiajs/ogygia/pull/3318) [`c01af81`](https://github.com/ogygiajs/ogygia/commit/c01af81b1e4af9a5f96026009ae3b637542d8482) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A deferred region whose endpoint is on another origin now fails like any hole that can never be answered, telling the `holeFailed` hook and saying `region_fetch_failed`, instead of silently keeping its fallback.

- [#3396](https://github.com/ogygiajs/ogygia/pull/3396) [`c0a4942`](https://github.com/ogygiajs/ogygia/commit/c0a4942cb71d8a6149d2636039abb52b669709fc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An inlined region sheet in the head is not duplicated as a link on client navigation or a hole answer: both name the same sheet by resolved URL.

- [#3180](https://github.com/ogygiajs/ogygia/pull/3180) [`08c39c3`](https://github.com/ogygiajs/ogygia/commit/08c39c3bbe75f76893c4e0d3248e77a496be3a81) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island whose file breaks mid-download after the tab comes back online now asks for it again and wakes, and one whose file's import failed asks once more, then also says `chunk_reload_needed` when it gives up.

- [#2899](https://github.com/ogygiajs/ogygia/pull/2899) [`337b94e`](https://github.com/ogygiajs/ogygia/commit/337b94ed3fac5393d210b9a6dbf207e848b87e83) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A form value kept across a navigation no longer replaces what the visitor typed into the field before its island woke, or after the island hydrated again.

- [#3337](https://github.com/ogygiajs/ogygia/pull/3337) [`e219263`](https://github.com/ogygiajs/ogygia/commit/e2192636ed29df15960bc3f5be3c87fabc3f5bc6) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page no longer carries an `application/ogygia-env` script, so an island reads Kit's public env only from the `env.js` the runtime loads for its app.

- [#3336](https://github.com/ogygiajs/ogygia/pull/3336) [`3ab456b`](https://github.com/ogygiajs/ogygia/commit/3ab456b4e43109171a2de61d877b34f8e07d29fb) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island that reads Kit's dynamic public env on a page Kit never starts (a server island, a prerendered or prefetched page, a federated peer) now reads the deployed server's value from Kit's own `env.js`.

- [#3324](https://github.com/ogygiajs/ogygia/pull/3324) [`b779454`](https://github.com/ogygiajs/ogygia/commit/b779454ffd1992e02d28d1f590bcbfe22d6fab64) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Under a strict `style-src`, a region sheet arriving after the page's policy went out, or past a 4 KB budget of inlined hashes, now comes as a `<link>` to its built file and applies.

- [#3323](https://github.com/ogygiajs/ogygia/pull/3323) [`e207e18`](https://github.com/ogygiajs/ogygia/commit/e207e18c3e42dc03447507a4386954668ba5cf77) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A late region inside a streamed page's slot is now cancelled on the server when the page throws or replaces that slot, instead of being baked and then silently dropped in the browser.

- [#3172](https://github.com/ogygiajs/ogygia/pull/3172) [`8a6efcb`](https://github.com/ogygiajs/ogygia/commit/8a6efcb5f2c05354482ebcd42cb6fe9a83ef26aa) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A baked held region whose value changes before its first effect now shows the new value: its first tick is the value the server wrote, and the new one follows.

- [#3110](https://github.com/ogygiajs/ogygia/pull/3110) [`ca75c87`](https://github.com/ogygiajs/ogygia/commit/ca75c87b6a890b25b64ddfa8a3c769b7500f19ee) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A baked held region whose first tick ran while it was out of the page, then put back, now fires `ogygia:live` once, where before it never fired.

- [#3110](https://github.com/ogygiajs/ogygia/pull/3110) [`ca75c87`](https://github.com/ogygiajs/ogygia/commit/ca75c87b6a890b25b64ddfa8a3c769b7500f19ee) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A baked held live region shows its address's stored answer on its first tick when the store has moved past the value the page was served with, instead of keeping the server HTML.

- [#3334](https://github.com/ogygiajs/ogygia/pull/3334) [`9f00e26`](https://github.com/ogygiajs/ogygia/commit/9f00e2667a0d8daf3cd687e63d6aebf118c0b796) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A baked held region whose client value differs from the one the server rendered now shows the client's value: the server writes the rendered value's address and version on the element, and the element judges against that.

- [#3110](https://github.com/ogygiajs/ogygia/pull/3110) [`ca75c87`](https://github.com/ogygiajs/ogygia/commit/ca75c87b6a890b25b64ddfa8a3c769b7500f19ee) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A static held region that leaves the page while an answer waits on its stylesheet now paints that answer once put back, instead of keeping the older one until the next write.

- [#3183](https://github.com/ogygiajs/ogygia/pull/3183) [`fa5ac1f`](https://github.com/ogygiajs/ogygia/commit/fa5ac1f4c7fb78a758d5d27d7f29e69741960105) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A static held region put back after the frame store let its address go now shows its last tick when that tick never painted, instead of the answer before it.

- [#3110](https://github.com/ogygiajs/ogygia/pull/3110) [`ca75c87`](https://github.com/ogygiajs/ogygia/commit/ca75c87b6a890b25b64ddfa8a3c769b7500f19ee) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A static held live region shows what its address's store holds after a put-back, a dropped tick or a `$state` copy of its value, and a value no decode wrote never repaints a stored answer.

- [#3409](https://github.com/ogygiajs/ogygia/pull/3409) [`40c56b4`](https://github.com/ogygiajs/ogygia/commit/40c56b4b0da99d3959feddc2df270cee7a544e1c) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An orderless live tick that arrives while its region is out of the page is put back at the order it arrived, so the tick before it no longer hides it.

- [#3177](https://github.com/ogygiajs/ogygia/pull/3177) [`67ac7a3`](https://github.com/ogygiajs/ogygia/commit/67ac7a3e7c656c22739a91f82561a687184a94af) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A held region's waits end once the tick they belong to is superseded, a superseded tick never paints, and a region that leaves mid-download keeps its place in the downloads line until the download is done.

- [#3039](https://github.com/ogygiajs/ogygia/pull/3039) [`9f5d8dc`](https://github.com/ogygiajs/ogygia/commit/9f5d8dc74f340f3cea6d1d3e6c03826d5c0cf5c5) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Built modules no longer start with a stray `import.meta.env?.DEV;` statement, and keep their file-head JSDoc.

- [#3361](https://github.com/ogygiajs/ogygia/pull/3361) [`253a898`](https://github.com/ogygiajs/ogygia/commit/253a89881ff7045d9412623e4d0a5e92fe1a8154) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The markup model keeps the browser's formatting-element markers and order, closes a heading below a closed `<p>`, and reads a template's `<caption>` and table rows as the browser does.

- [#2525](https://github.com/ogygiajs/ogygia/pull/2525) [`95775e6`](https://github.com/ogygiajs/ogygia/commit/95775e669acd728006dc7887c63662eecb38f152) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A client navigation or a fetched region now reads `<noscript>` content as text, as a full page load does, so a style or stylesheet inside it no longer applies.

- [#2546](https://github.com/ogygiajs/ogygia/pull/2546) [`acff7f6`](https://github.com/ogygiajs/ogygia/commit/acff7f66662a49de0e24390047e64fc9186e426f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A `<noscript>` in an open declarative shadow root or a template no longer gets wrapped in a reopened formatting element after a client navigation or a fetched region.

- [#3170](https://github.com/ogygiajs/ogygia/pull/3170) [`5da3eda`](https://github.com/ogygiajs/ogygia/commit/5da3eda07b1c9fc32ba6ffe2e35c44930f6b412f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page's own stylesheet that an island file lists now stays through a navigation while a region running that file stays on the page.

- [#3234](https://github.com/ogygiajs/ogygia/pull/3234) [`888ba4e`](https://github.com/ogygiajs/ogygia/commit/888ba4eb58ac7378626c422e4d6133654b94a93b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Origin refuses the CDN grant with `strip_conflict` and warns `postrender_strip_conflict` when the edge strips a query parameter the app lists in `vary.query`.

- [#3333](https://github.com/ogygiajs/ogygia/pull/3333) [`baf4076`](https://github.com/ogygiajs/ogygia/commit/baf40768faabf02d1443ea7a0a65b08e9e5d953c) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A rewrite sheet sent in an earlier streamed chunk now stays on a navigation that keeps a region from a later chunk that asked for it: the document tail names those later regions.

- [#3322](https://github.com/ogygiajs/ogygia/pull/3322) [`e0a5883`](https://github.com/ogygiajs/ogygia/commit/e0a58830345de2f4e19fbf6d916ab1abaa513a84) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The router now tells an entry pushed with a copy of the current history state apart from the entry it copied, so reading the page no longer moves the copied entry to the copy's address.

- [#3415](https://github.com/ogygiajs/ogygia/pull/3415) [`553f5be`](https://github.com/ogygiajs/ogygia/commit/553f5be134f06c8457bc299f0f3c84e9ae0413c2) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A router step back that the browser keeps refusing stops after one more try at its bound instead of retrying forever.

- [#3332](https://github.com/ogygiajs/ogygia/pull/3332) [`4bd1e12`](https://github.com/ogygiajs/ogygia/commit/4bd1e12552117ee443588fccd86f195be5ac36fa) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A live snippet whose component renders `<svelte:head>` now leaves one `<title>` and one copy of its head tags once it wakes, as an island's own head does.

- [#3340](https://github.com/ogygiajs/ogygia/pull/3340) [`cc5f4f0`](https://github.com/ogygiajs/ogygia/commit/cc5f4f0033295c3566b1e428a0a1a7ae536230d1) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In Safari, a lazy chunk stuck on a failed download now says `chunk_reload_needed` even when core's own status check failed to download too, because that check is now retried like any other chunk.

- [#3373](https://github.com/ogygiajs/ogygia/pull/3373) [`e804337`](https://github.com/ogygiajs/ogygia/commit/e804337b3fd4c2d49c00b181e9987a8dff5a9ea7) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Where a body or head ends, and how many templates a streamed chunk leaves open, now follow the browser: a `</template>` in a comment, script or attribute closes nothing, and a `</head>` in a head `<template>` is not its end.

- [#3312](https://github.com/ogygiajs/ogygia/pull/3312) [`8cac1f4`](https://github.com/ogygiajs/ogygia/commit/8cac1f429c8bfd08983cfdf40b44b36e052b9a64) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page's take-back now keeps the page out of this process's hits while a put the backend said failed could still land after it, and a late evict answer no longer clears a newer doubt.

- [#3321](https://github.com/ogygiajs/ogygia/pull/3321) [`51a5b7d`](https://github.com/ogygiajs/ogygia/commit/51a5b7d26ac0ef20492cf41291830048b26e2598) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A refused or unanswered tag evict now hides only the stored pages carrying that tag, not every page rendered before it; pages stored by an earlier version record no tags and are still hidden.

- [#3242](https://github.com/ogygiajs/ogygia/pull/3242) [`c2c870b`](https://github.com/ogygiajs/ogygia/commit/c2c870ba50e0e727c2ed72bb0e229700be07262f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A vary store's take-back now holds its page out of hits until every put has landed and the evict after them answered, so a put that outlives its ticket no longer brings back the page from before a clear.
- Updated dependencies [[`f088d90`](https://github.com/ogygiajs/ogygia/commit/f088d907aff5d4ee5308e9e6659849f94e1d9ba2), [`e7f696e`](https://github.com/ogygiajs/ogygia/commit/e7f696e4e2197606b9c1884d9e130ce6ccfb42ee), [`57184b3`](https://github.com/ogygiajs/ogygia/commit/57184b3dac79f3c41966224fa337032f78d72aff), [`9cb9551`](https://github.com/ogygiajs/ogygia/commit/9cb9551d4ab6fdec935842216844a64ee39e7c8c), [`0c1e1c6`](https://github.com/ogygiajs/ogygia/commit/0c1e1c6936745d4260e539c0f2e265daf172a5cc), [`2b7d179`](https://github.com/ogygiajs/ogygia/commit/2b7d17983ab60745493bb6d68997342420c23a91), [`51f8c52`](https://github.com/ogygiajs/ogygia/commit/51f8c52c54ff7eb2c7b3d14deb35f44547d8ff60), [`8ec572a`](https://github.com/ogygiajs/ogygia/commit/8ec572a721ea4e2942e4f1dc127f1b5268aef0df), [`08187f4`](https://github.com/ogygiajs/ogygia/commit/08187f43e4106ba1aef962426a08d2eb06f34836), [`d0a8418`](https://github.com/ogygiajs/ogygia/commit/d0a841871ecf314cc67d9d537f261ffe07f195c8), [`8a2805a`](https://github.com/ogygiajs/ogygia/commit/8a2805a7eff7bf388904330f8983f6d8f14e3b66), [`45e3c5a`](https://github.com/ogygiajs/ogygia/commit/45e3c5a46cf1d1025bed1edcbf5ed734f097c6d3)]:
  - @ogygia/machine@0.20.0

## 0.19.4

### Patch Changes

- [#2749](https://github.com/ogygiajs/ogygia/pull/2749) [`a425f30`](https://github.com/ogygiajs/ogygia/commit/a425f30c4e414e7a078a42c97c4ef7061dd510a2) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region waiting on a visible wake that holds only comments and whitespace now gets a box once watched, so it wakes when scrolled to; a text-only region keeps none.
- Updated dependencies []:
  - @ogygia/machine@0.19.4

## 0.19.3

### Patch Changes

- [#2732](https://github.com/ogygiajs/ogygia/pull/2732) [`e7e418c`](https://github.com/ogygiajs/ogygia/commit/e7e418c472291825e984d58807bf4c950c44e2e6) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region with nothing in it yet (a client-only one) that wakes when visible now wakes once scrolled to: every page's head gives such a region an inline box until it wakes, with its hash added to a strict `style-src`.

- [#2715](https://github.com/ogygiajs/ogygia/pull/2715) [`9d9d1b6`](https://github.com/ogygiajs/ogygia/commit/9d9d1b6edb4d0a0468ca387ab9c9cc77b1bf4ae7) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The hydrate chunk no longer ships the head marker pass when no island renders `<svelte:head>`, nor a peer fragment's hydrate call without federation.

- [#2734](https://github.com/ogygiajs/ogygia/pull/2734) [`b3d0146`](https://github.com/ogygiajs/ogygia/commit/b3d0146f7ff6a00177a9e469ae78d844071fe7b5) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island's sheet inlined under Kit's `inlineStyleThreshold` now applies under a strict `style-src`: its hash joins the page's policy, as does a mounted fragment's inline styles.

- [#2723](https://github.com/ogygiajs/ogygia/pull/2723) [`f586150`](https://github.com/ogygiajs/ogygia/commit/f5861506c41534d77c961fb699fcf7295076cf2d) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A lazy chunk's error or warning, printed where no runtime booted, now ends its link with the message's arguments (`?name=…`), as every other ogygia message does.

- [#2729](https://github.com/ogygiajs/ogygia/pull/2729) [`8192711`](https://github.com/ogygiajs/ogygia/commit/8192711f29c4a56af1e8cebebeb2cd226c68b171) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The runtime boot no longer ships the page navigation's helpers when the build has neither the router nor the MPA navigation handle.

- [#2723](https://github.com/ogygiajs/ogygia/pull/2723) [`f586150`](https://github.com/ogygiajs/ogygia/commit/f5861506c41534d77c961fb699fcf7295076cf2d) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Four runtime errors (`slot_not_linked`, `devalue_not_loaded`, `request_event_server_only`, `runtime_load_failed`) now go through the message system, so dev prints their wording and every link has one format.

- [#2739](https://github.com/ogygiajs/ogygia/pull/2739) [`23cd897`](https://github.com/ogygiajs/ogygia/commit/23cd89752355bc21b2463a9bca13ff1e8e3afebd) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In dev, a region that wakes when visible but rendered nothing on the server now says so (`region_visible_empty`), once per region, and how to reserve its space.
- Updated dependencies [[`f586150`](https://github.com/ogygiajs/ogygia/commit/f5861506c41534d77c961fb699fcf7295076cf2d), [`f586150`](https://github.com/ogygiajs/ogygia/commit/f5861506c41534d77c961fb699fcf7295076cf2d)]:
  - @ogygia/machine@0.19.3

## 0.19.2

### Patch Changes

- [#2699](https://github.com/ogygiajs/ogygia/pull/2699) [`cf3e411`](https://github.com/ogygiajs/ogygia/commit/cf3e411e80639ac88f6f0ab2ce5fd593740aba32) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Each region a remote call or a page render answers now carries only the `page.data` keys its own islands read, not keys an earlier answer of the same request asked for.

- [#2691](https://github.com/ogygiajs/ogygia/pull/2691) [`f1eb3be`](https://github.com/ogygiajs/ogygia/commit/f1eb3bef10d4beea932f0f4d394f6ae3d38657fe) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A stylesheet an island's file brought no longer comes back as a second copy when the next page already lists it.

- [#2709](https://github.com/ogygiajs/ogygia/pull/2709) [`127b8ff`](https://github.com/ogygiajs/ogygia/commit/127b8ff11f69da5a6b5085041574ac4b1293bffe) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole answer the app's pass cut short (a cancelled request, an element it could not render) now goes out `private, no-store` instead of staying in the browser cache.

- [#2709](https://github.com/ogygiajs/ogygia/pull/2709) [`127b8ff`](https://github.com/ogygiajs/ogygia/commit/127b8ff11f69da5a6b5085041574ac4b1293bffe) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page the app's pass cut short before its headers went out now gets `no-store` (kept `private` if it was), even over a shared cache header; a later streamed cut keeps its headers, but postrender still never stores it.

- [#2709](https://github.com/ogygiajs/ogygia/pull/2709) [`127b8ff`](https://github.com/ogygiajs/ogygia/commit/127b8ff11f69da5a6b5085041574ac4b1293bffe) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A cut render whose headers cannot be changed now warns `cut_response_unmarked` instead of the personal-page warning.

- [#2702](https://github.com/ogygiajs/ogygia/pull/2702) [`9ad3185`](https://github.com/ogygiajs/ogygia/commit/9ad3185256b174ad75f85b19a9a7908ac07db843) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Page data, seeds and the env seed now refuse a value cut off from its built-in prototype, or built on an app object with no prototype, with the coded error `value_lost_its_prototype`.

- [#2702](https://github.com/ogygiajs/ogygia/pull/2702) [`9ad3185`](https://github.com/ogygiajs/ogygia/commit/9ad3185256b174ad75f85b19a9a7908ac07db843) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region prop whose prototype chain hides a function is refused, and a Map, Set, Date, RegExp, Error, boxed primitive, buffer or typed array cut off from its prototype fails with a coded error, not crossing as plain.

- [#2691](https://github.com/ogygiajs/ogygia/pull/2691) [`f1eb3be`](https://github.com/ogygiajs/ogygia/commit/f1eb3bef10d4beea932f0f4d394f6ae3d38657fe) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Several region CSS styles from one answer now go into the head in the answer's order, not reversed.

- [#2697](https://github.com/ogygiajs/ogygia/pull/2697) [`9175f7a`](https://github.com/ogygiajs/ogygia/commit/9175f7aaa46aacb48ae8e4d086fa82c41e6a0947) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A short `secret` is refused in every build, including one made with `NODE_ENV=development`; only the Vite dev server accepts it.

- [#2702](https://github.com/ogygiajs/ogygia/pull/2702) [`9ad3185`](https://github.com/ogygiajs/ogygia/commit/9ad3185256b174ad75f85b19a9a7908ac07db843) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A store built on a prototype of the app that has no prototype of its own is now refused, naming that prototype's method, instead of crossing without it.

- [#2687](https://github.com/ogygiajs/ogygia/pull/2687) [`98c8f62`](https://github.com/ogygiajs/ogygia/commit/98c8f62028f1256487041374f734f9e64418d690) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Without the router, an app whose islands never render `<svelte:head>` no longer ships island head tracking (about 0.6 kB brotli); a `<title>` such an island adds from code no longer replaces the page's.
- Updated dependencies [[`127b8ff`](https://github.com/ogygiajs/ogygia/commit/127b8ff11f69da5a6b5085041574ac4b1293bffe)]:
  - @ogygia/machine@0.19.2

## 0.19.1

### Patch Changes

- Updated dependencies []:
  - @ogygia/machine@0.19.1

## 0.19.0

### Patch Changes

- [#2643](https://github.com/ogygiajs/ogygia/pull/2643) [`03aa0bc`](https://github.com/ogygiajs/ogygia/commit/03aa0bc0239203f04ab05dc09dc4450ee03880e1) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The markup model now reads a link or other formatting tag that the browser adopts past a block as the browser does: it takes that element out, and the block stays open, so later matches are no longer refused.

- [#2593](https://github.com/ogygiajs/ogygia/pull/2593) [`be2686e`](https://github.com/ogygiajs/ogygia/commit/be2686e92bb59ed946947dd75984198cbc6adb2d) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A failed hydrate's put-back now gives each field the value, tick or chosen option it had before the hydrate, not what the failed component set.

- [#2589](https://github.com/ogygiajs/ogygia/pull/2589) [`0c2c593`](https://github.com/ogygiajs/ogygia/commit/0c2c593a37cc65e02e2a878277619af541f4f85f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A failed hydrate now puts the server HTML back in a region whose component took it off the page, instead of leaving it empty.

- [#2595](https://github.com/ogygiajs/ogygia/pull/2595) [`c3ba50a`](https://github.com/ogygiajs/ogygia/commit/c3ba50a7f1d8c7a4fdb75bb259b8a1359dbee62f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A failed hydrate's put-back now gives the region element the attributes it had as its hydrate began, undoing what the failed component set on it.

- [#2594](https://github.com/ogygiajs/ogygia/pull/2594) [`dc36422`](https://github.com/ogygiajs/ogygia/commit/dc364223c7ad8032ce3f026c43a49cab6673e6fb) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A failed hydrate's put-back now keeps an element's open shadow root, declared or script-attached, with its listeners, slots, sheets, typed values and focus, and gives the element the server's attributes and light content.

- [#2639](https://github.com/ogygiajs/ogygia/pull/2639) [`3abfc4f`](https://github.com/ogygiajs/ogygia/commit/3abfc4f5070a3cfd22a527d797d6aceecf9b2b8d) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region whose component renders no element (only `onMount` or `$effect`) hydrates again with no `hydration_mismatch` warnings, on a csr=false page and inside a lake on a Kit page.
- Updated dependencies []:
  - @ogygia/machine@0.19.0

## 0.18.1

### Patch Changes

- Updated dependencies []:
  - @ogygia/machine@0.18.1

## 0.18.0

### Minor Changes

- [#2470](https://github.com/ogygiajs/ogygia/pull/2470) [`40a0b15`](https://github.com/ogygiajs/ogygia/commit/40a0b15a83a98ff8dba6e6722248bc63a7467cdb) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Every `<ogygia-region>` the server writes is now `display: contents`: it takes no box, its elements lay out as the parent's own, and CSS setting the wrapper's margin or size, or its display without `!important`, no longer applies.

- [#2524](https://github.com/ogygiajs/ogygia/pull/2524) [`0b45173`](https://github.com/ogygiajs/ogygia/commit/0b45173bde615a2695293fc49b60828bdf46d6fc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Behavior change: a held or server region's prop that is a function, or a store with methods ogygia cannot rebuild, is now refused, naming the region and the prop, instead of the region quietly losing its endpoint.

- [#2470](https://github.com/ogygiajs/ogygia/pull/2470) [`40a0b15`](https://github.com/ogygiajs/ogygia/commit/40a0b15a83a98ff8dba6e6722248bc63a7467cdb) Thanks [@PuruVJ](https://github.com/PuruVJ)! - For `wake="visible"`, a box-less `<ogygia-region>` that holds a box-less web component, shadow host, slot, or element with drawing generated content now counts as on screen; wrap the component in a box for exact laziness.

- [#2524](https://github.com/ogygiajs/ogygia/pull/2524) [`0b45173`](https://github.com/ogygiajs/ogygia/commit/0b45173bde615a2695293fc49b60828bdf46d6fc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Behavior change: a custom store with extra methods (such as a persisted store's `reset`) whose factory ogygia does not know is now refused, naming the method; fix it by wrapping its factory in `import.meta.og.store(factory)`.

- [#2319](https://github.com/ogygiajs/ogygia/pull/2319) [`d088ec9`](https://github.com/ogygiajs/ogygia/commit/d088ec98fdf72d6af20b853dc3412af1f267d56a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The dev-only seed-shaping messages now name `datashake()` instead of `dataShake()`.

- [#2419](https://github.com/ogygiajs/ogygia/pull/2419) [`4e0efc8`](https://github.com/ogygiajs/ogygia/commit/4e0efc87e9f679fa3440898a21fcb4325902ae03) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A callback that takes no arguments and reaches an island's props at render now stops the server render with `function_prop_cannot_cross`, instead of arriving in the browser as an empty prop.

### Patch Changes

- [#2513](https://github.com/ogygiajs/ogygia/pull/2513) [`838cd91`](https://github.com/ogygiajs/ogygia/commit/838cd91a97e76fef784dccc9553ba0a832515b20) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An ogygia URL whose path Kit would read as a route (a `[param]`, a `(group)` or an empty segment) now keeps its path after Kit's prefix, instead of throwing Kit's missing-parameter error.

- [#2536](https://github.com/ogygiajs/ogygia/pull/2536) [`0677d52`](https://github.com/ogygiajs/ogygia/commit/0677d52df840be2d0f91b7b4d3ab2673a264ae9f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A navigation to a page whose holes are still loading in a batch the page it leaves sent no longer asks for them again: the batch goes on for the next page.

- [#2443](https://github.com/ogygiajs/ogygia/pull/2443) [`552a84f`](https://github.com/ogygiajs/ogygia/commit/552a84f0185a35c0813bc7c461e82255a3b60d80) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A server-router page that a router module imports with `import()` now has its component CSS linked, in dev and in a build, without loading it when the router starts.

- [#2394](https://github.com/ogygiajs/ogygia/pull/2394) [`e859667`](https://github.com/ogygiajs/ogygia/commit/e859667b209e3153c8d0f295caf8698814f17600) Thanks [@PuruVJ](https://github.com/PuruVJ)! - When the server answers a batch of regions with a server error or a 429, the batch counts as one failed try and its regions ask again together.

- [#2379](https://github.com/ogygiajs/ogygia/pull/2379) [`680748e`](https://github.com/ogygiajs/ogygia/commit/680748ed56195ff9ce5b3546a0c1eaf01566bbb0) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A batch of holes now waits 17 s of quiet instead of 10 s before giving up, so a slow upstream no longer makes every hole ask again on its own.

- [#2555](https://github.com/ogygiajs/ogygia/pull/2555) [`be539ee`](https://github.com/ogygiajs/ogygia/commit/be539eee0e33bc1f49b8edf550321dd97be0f78e) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A `</body>` inside a `<template>` no longer counts as the end of the page's body, so scripts injected before the body's end land where the browser runs them, even when the template opened in an earlier chunk.

- [#2520](https://github.com/ogygiajs/ogygia/pull/2520) [`2cd8973`](https://github.com/ogygiajs/ogygia/commit/2cd8973df3bff95f7b5bc7c5c8cfed313ed7ea6c) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A callback that takes arguments, handed to an island from a component's props, now stops the render with `function_prop_cannot_cross` instead of crossing silently as an empty snippet.

- [#2376](https://github.com/ogygiajs/ogygia/pull/2376) [`f5c87ae`](https://github.com/ogygiajs/ogygia/commit/f5c87ae9ebb38c39d82f1ec79ff18a80a6a7be99) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A transportable class module whose code throws as it runs is now said as a module that threw (`failure=threw`), not as a download that got an error status.

- [#2376](https://github.com/ogygiajs/ogygia/pull/2376) [`f5c87ae`](https://github.com/ogygiajs/ogygia/commit/f5c87ae9ebb38c39d82f1ec79ff18a80a6a7be99) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A transportable class module whose URL is on no code origin of the page is now said as refused, not as a module whose code threw.

- [#2527](https://github.com/ogygiajs/ogygia/pull/2527) [`4bccae7`](https://github.com/ogygiajs/ogygia/commit/4bccae70b7db66bf447e0b1f92b2ec73e3c6aa40) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A Svelte component passed as an island or region prop is now refused with `function_prop_cannot_cross` instead of crossing as a frozen copy of its default render.

- [#2524](https://github.com/ogygiajs/ogygia/pull/2524) [`0b45173`](https://github.com/ogygiajs/ogygia/commit/0b45173bde615a2695293fc49b60828bdf46d6fc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A `setContext` store with methods ogygia cannot rebuild no longer stops the page: that key stays out of islands, the server warns `store_method_cannot_cross` naming it, and an island that reads it fails with that code.

- [#2362](https://github.com/ogygiajs/ogygia/pull/2362) [`7f0c8ed`](https://github.com/ogygiajs/ogygia/commit/7f0c8ed7f8534283cb62b57da0500f5d223e632a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `ogygia.handle()` now records the cookies a request sets, so an answer a plugin builds outside Kit's `resolve` can send them.

- [#2419](https://github.com/ogygiajs/ogygia/pull/2419) [`4e0efc8`](https://github.com/ogygiajs/ogygia/commit/4e0efc87e9f679fa3440898a21fcb4325902ae03) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In dev, a cookie a hook sets before `ogygia.handle()` runs is now reported as `cookie_set_before_handle`, since a plugin's own answer cannot send it.

- [#2379](https://github.com/ogygiajs/ogygia/pull/2379) [`680748e`](https://github.com/ogygiajs/ogygia/commit/680748ed56195ff9ce5b3546a0c1eaf01566bbb0) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The holes a page loads at once now start as one batch request from the head, so the page's `load` runs once per page view instead of once per hole.

- [#2394](https://github.com/ogygiajs/ogygia/pull/2394) [`e859667`](https://github.com/ogygiajs/ogygia/commit/e859667b209e3153c8d0f295caf8698814f17600) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region whose link has expired (a page kept in a cache longer than its links last) asks for a fresh link at once, instead of first sending a request the server refuses.

- [#2524](https://github.com/ogygiajs/ogygia/pull/2524) [`0b45173`](https://github.com/ogygiajs/ogygia/commit/0b45173bde615a2695293fc49b60828bdf46d6fc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A callback kept as an extra property of an array, a Date, a RegExp, a Map, a Set or a boxed value in an island prop is now refused, instead of being dropped without a word.

- [#2376](https://github.com/ogygiajs/ogygia/pull/2376) [`f5c87ae`](https://github.com/ogygiajs/ogygia/commit/f5c87ae9ebb38c39d82f1ec79ff18a80a6a7be99) Thanks [@PuruVJ](https://github.com/PuruVJ)! - On a Kit page, a page fact holding a value whose class did not load no longer makes dev warn `region_newer_page_data` for that key when it matches the page data.

- [#2440](https://github.com/ogygiajs/ogygia/pull/2440) [`05f9114`](https://github.com/ogygiajs/ogygia/commit/05f9114eaf76903330faf6ef993afe00e310bb0d) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A resource marked `fetchpriority="HIGH"` in any letter case now counts as critical in happy-dom, as it already did in browsers.

- [#2376](https://github.com/ogygiajs/ogygia/pull/2376) [`f5c87ae`](https://github.com/ogygiajs/ogygia/commit/f5c87ae9ebb38c39d82f1ec79ff18a80a6a7be99) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island or live region whose first `$effect` or `onMount` throws now fails its own wake and says `island_hydrate_failed` once and tells `regionFailed`, while every other region still wakes.

- [#2440](https://github.com/ogygiajs/ogygia/pull/2440) [`05f9114`](https://github.com/ogygiajs/ogygia/commit/05f9114eaf76903330faf6ef993afe00e310bb0d) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Leaving a page with a form no longer throws in happy-dom, and a form marked `autocomplete="OFF"` in any letter case keeps no field there.

- [#2524](https://github.com/ogygiajs/ogygia/pull/2524) [`0b45173`](https://github.com/ogygiajs/ogygia/commit/0b45173bde615a2695293fc49b60828bdf46d6fc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A frozen or sealed store marked with its factory now crosses with its methods rebuilt, instead of warning `store_not_extensible` and arriving as a plain writable.

- [#2416](https://github.com/ogygiajs/ogygia/pull/2416) [`c899d8b`](https://github.com/ogygiajs/ogygia/commit/c899d8bd70f035b3fbf574e71c32474dd7e460ef) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A router navigation no longer adds a second copy of a page sheet a deferred region already put in the head.

- [#2419](https://github.com/ogygiajs/ogygia/pull/2419) [`4e0efc8`](https://github.com/ogygiajs/ogygia/commit/4e0efc87e9f679fa3440898a21fcb4325902ae03) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A cached region that reads `page.data` now looks its page up on a cache hit too.

- [#2419](https://github.com/ogygiajs/ogygia/pull/2419) [`4e0efc8`](https://github.com/ogygiajs/ogygia/commit/4e0efc87e9f679fa3440898a21fcb4325902ae03) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A cached region that reads no page data no longer carries page data that another region in the same batch asked for.

- [#2377](https://github.com/ogygiajs/ogygia/pull/2377) [`4af8a3a`](https://github.com/ogygiajs/ogygia/commit/4af8a3ae80081cb80850bf323ec4a7a3b99cbd38) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A cached region (a hole with `maxAge`) that reads `page.data` is now kept only for visitors with the same page data, and never after a failed lookup, so one visitor's data never reaches another.

- [#2394](https://github.com/ogygiajs/ogygia/pull/2394) [`e859667`](https://github.com/ogygiajs/ogygia/commit/e859667b209e3153c8d0f295caf8698814f17600) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page's failing regions share one retry budget, so ten regions failing for good send at most twelve requests instead of thirty, while regions in a short server blip all still fill.

- [#2394](https://github.com/ogygiajs/ogygia/pull/2394) [`e859667`](https://github.com/ogygiajs/ogygia/commit/e859667b209e3153c8d0f295caf8698814f17600) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region that failed to load waits a random part of its retry time, so the regions of a page that failed together no longer all ask the server again at the same moment.

- [#2458](https://github.com/ogygiajs/ogygia/pull/2458) [`28ddb73`](https://github.com/ogygiajs/ogygia/commit/28ddb73bf2874339975bb5371aabe44a4572b592) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A render that reads an identity header a proxy adds (a user, email, principal, OIDC, JWT assertion or client certificate header) is now treated as personal, so its cached output is never shared across visitors.

- [#2437](https://github.com/ogygiajs/ogygia/pull/2437) [`584e31e`](https://github.com/ogygiajs/ogygia/commit/584e31e2725110bc8938bc1f4da90a709b9ca2e9) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A failed hydrate that cannot fully put the server HTML back now says so with `island_not_put_back`: no copy was kept (a region over 512 KB, or empty at connect), its elements no longer line up, or the put-back threw.

- [#2362](https://github.com/ogygiajs/ogygia/pull/2362) [`7f0c8ed`](https://github.com/ogygiajs/ogygia/commit/7f0c8ed7f8534283cb62b57da0500f5d223e632a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A new server warning, `late_region_failed`, says when a part of a streamed page failed after the page went out, with the error, since its slot shows the visitor only an error card.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The tag walk marks text or a comment after `</body>` or `</html>` as contested while elements are still open, since browsers move it elsewhere; the rewrite then stops instead of writing a mark there.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An end tag like `</foreignObject>` read in math that would close an svg element of that name now makes the tag walk contested, since Firefox closes it and Chromium and WebKit do not.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Text or an element in a `<colgroup>` now closes it in the markup walk, as browsers do, and leaves the walk unsure, since browsers move it before the table.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The tag walk marks an end tag that closes through an open `<dialog>` as unsure, since Firefox keeps it from closing and Chromium and WebKit do not.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A formatting element's end tag with an open `<dialog>` inside it now makes the markup walk contested, since Firefox copies the element around the dialog.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The tag walk reads `</br>` as a `<br>`, so it reopens formatting cut by `</p>` the way browsers do, and a region after it is no longer misplaced.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A `<font>` with `color`, `face` or `size`, and an `<annotation-xml>` with an HTML `encoding`, now read as HTML inside svg and math, as the browser reads them.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The tag walk keeps the form the parser remembers: a later `<form>` is ignored until `</form>`, a form in a table closes at once, and `</form>` with elements open takes the form out.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Text or an element that the browser moves out of a table now leaves the markup walk unsure, instead of being read inside the table.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An `<input type="hidden">` in a table no longer makes the markup walk unsure: browsers keep it in the table.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The tag walk marks a formatting element with an `og-h` mark as unsure when a tag cuts it, or when the walk grows unsure while it is open, since the browser may copy it, mark included.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A `</p>` or `</br>` at an svg or math integration point now makes the tag walk contested, since Firefox reads it apart from Chromium and WebKit.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The tag walk no longer lets an end tag like `</desc>`, `</title>` or `</mi>` close its svg or math element while an HTML tag is open inside it, since browsers ignore that end tag.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The tag walk stays linear in time on a page that repeats `<p><b>x</p>` many times.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An end tag read in svg or math opened inside a formatting element the browser opened again now stops there, as the browser does, instead of closing an outer svg or math element.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The tag walk now knows the formatting element a browser opens again after a closing tag cut it, so a heading or option after `<p><b>x</p>` closes what the browser closes.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An end tag that only an open `<search>` keeps from closing is now read as contested, since browsers disagree on it, so no mark after it is trusted.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The tag walk marks a second `<body>` or `<html>` with an `og-` attribute as unsure, since browsers copy its attributes onto the first.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The tag walk reads `<select>` the way browsers now parse it: a select walls off `<p>` and `</div>`, and `<input>`, `<select>`, `<option>`, `<optgroup>`, `<hr>` and `</select>` close what the browser closes.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A `<selectedcontent>` makes the tag walk contested from there, since some engines fill it with a copy of the selected option.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An end tag like `</foreignObject>` read in svg that would close an HTML element of that name now makes the tag walk contested, since Firefox closes it and Chromium and WebKit do not.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An end tag that closes an HTML element an `<svg>` or `<math>` sits in now closes the svg too, as the browser does.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The markup walk now reads `<svg>` and `<math>` as the browser does: CDATA is text, `style` and `script` hold markup, and HTML rules return inside `foreignObject`.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The tag walk no longer lets an HTML table or form tag close an svg or math element of the same name, and it reads a `<table>` inside a table the way the parser does.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The markup walk now follows the browser for tables, lists, forms and `<body>`: a `<td>` outside any table is ignored, and a `<form>` inside a form is ignored.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The markup walk drops a tag inside a `<template>` that starts with a `<col>`, as browsers do, and is unsure after a dropped raw-text tag.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The tag walk marks a `<form>` in a table inside a `<template>`, or a start tag the parser ignores where the walk is already unsure, as unsure instead of trusting it.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The markup walk now reads table parts in a template as browsers do: it drops the ones they drop, and contests a marked one it cannot place.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Markup with many end tags that close nothing, such as deep mismatched svg, is now read in linear time instead of quadratic.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Where the browser may build the tree differently from the walk, such as a `</b>` that closes a `<b>` it opened again after `</p>`, the walk now marks later svg and raw-text reads as contested instead of guessing.

- [#2437](https://github.com/ogygiajs/ogygia/pull/2437) [`584e31e`](https://github.com/ogygiajs/ogygia/commit/584e31e2725110bc8938bc1f4da90a709b9ca2e9) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region whose hydrate fails now gets its server HTML back, keeping kept widgets, lakes, holes, {@html} content, typed fields and focus; one whose render reads a class whose download failed fails at once instead of rendering again.

- [#2524](https://github.com/ogygiajs/ogygia/pull/2524) [`0b45173`](https://github.com/ogygiajs/ogygia/commit/0b45173bde615a2695293fc49b60828bdf46d6fc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A callback inside an island prop (in an object, an array, a Map, a Set, a store or a `<Provide>` value) is now refused with `function_prop_cannot_cross` instead of crossing as an empty snippet.

- [#2524](https://github.com/ogygiajs/ogygia/pull/2524) [`0b45173`](https://github.com/ogygiajs/ogygia/commit/0b45173bde615a2695293fc49b60828bdf46d6fc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An object with no prototype in an island prop now arrives with no prototype, instead of as a plain object.

- [#2376](https://github.com/ogygiajs/ogygia/pull/2376) [`f5c87ae`](https://github.com/ogygiajs/ogygia/commit/f5c87ae9ebb38c39d82f1ec79ff18a80a6a7be99) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Page facts holding a transportable class now load that class first, and when it cannot load only that value fails, instead of every fact being dropped silently.

- [#2419](https://github.com/ogygiajs/ogygia/pull/2419) [`4e0efc8`](https://github.com/ogygiajs/ogygia/commit/4e0efc87e9f679fa3440898a21fcb4325902ae03) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page lookup that gives up now aborts its data request, so the page's `event.request.signal` fires, and a load still running after 60 s is written off and reported.

- [#2372](https://github.com/ogygiajs/ogygia/pull/2372) [`9dce6d3`](https://github.com/ogygiajs/ogygia/commit/9dce6d3db8a98ef6448096f4dbb9f1f52e25e7ed) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region rendered outside its page now waits at most 5 s for its page's data lookup, and a server runs at most 8 such page loads at once.

- [#2446](https://github.com/ogygiajs/ogygia/pull/2446) [`4c1f0f6`](https://github.com/ogygiajs/ogygia/commit/4c1f0f6877e8685c7afaddbed581261e1a91ecdb) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page lookup whose data answer has headers that cannot change now still learns the page's route and params, from a copy of that answer.

- [#2419](https://github.com/ogygiajs/ogygia/pull/2419) [`4e0efc8`](https://github.com/ogygiajs/ogygia/commit/4e0efc87e9f679fa3440898a21fcb4325902ae03) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A failed page lookup is now logged in production as `outside_page_data_unavailable`, with a rate limit, and the region still renders with an empty `page.data`.

- [#2446](https://github.com/ogygiajs/ogygia/pull/2446) [`4c1f0f6`](https://github.com/ogygiajs/ogygia/commit/4c1f0f6877e8685c7afaddbed581261e1a91ecdb) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A server region's page-facts lookup now runs every layout load and skips the page's own server load when the build proves it returns no key the regions read.

- [#2419](https://github.com/ogygiajs/ogygia/pull/2419) [`4e0efc8`](https://github.com/ogygiajs/ogygia/commit/4e0efc87e9f679fa3440898a21fcb4325902ae03) Thanks [@PuruVJ](https://github.com/PuruVJ)! - When stuck loads hold every page lookup place, new lookups now miss at once and the server says `outside_page_lookups_stuck` once.

- [#2446](https://github.com/ogygiajs/ogygia/pull/2446) [`4c1f0f6`](https://github.com/ogygiajs/ogygia/commit/4c1f0f6877e8685c7afaddbed581261e1a91ecdb) Thanks [@PuruVJ](https://github.com/PuruVJ)! - New warning `outside_page_nodes_differ`: Kit ran a route's loads differently from what the build saw, or matched its path to another route twice, so that route's lookups run every load again.

- [#2376](https://github.com/ogygiajs/ogygia/pull/2376) [`f5c87ae`](https://github.com/ogygiajs/ogygia/commit/f5c87ae9ebb38c39d82f1ec79ff18a80a6a7be99) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page seed or page context value whose transportable class did not load now fails only the regions that read it, while every other region wakes.

- [#2458](https://github.com/ogygiajs/ogygia/pull/2458) [`28ddb73`](https://github.com/ogygiajs/ogygia/commit/28ddb73bf2874339975bb5371aabe44a4572b592) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page's holes now render from the facts its own render recorded, for the same browser within 5 seconds, on routes whose page data no universal load changes, instead of running the page's server loads again.

- [#2394](https://github.com/ogygiajs/ogygia/pull/2394) [`e859667`](https://github.com/ogygiajs/ogygia/commit/e859667b209e3153c8d0f295caf8698814f17600) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Regions the server rate-limited (a 429) wait together for at least its `Retry-After`, plus a random part of it, then ask again together, so a rate limit no longer makes most of a page's regions give up at once.

- [#2376](https://github.com/ogygiajs/ogygia/pull/2376) [`f5c87ae`](https://github.com/ogygiajs/ogygia/commit/f5c87ae9ebb38c39d82f1ec79ff18a80a6a7be99) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region that wakes during a soft refresh no longer downloads a transportable class again after the refresh just gave it up: the page takes the refresh's tries and says it once.

- [#2376](https://github.com/ogygiajs/ogygia/pull/2376) [`f5c87ae`](https://github.com/ogygiajs/ogygia/commit/f5c87ae9ebb38c39d82f1ec79ff18a80a6a7be99) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A woken region whose render throws is now taken down alone and says `region_rerender_failed` once, so every other region keeps updating.

- [#2387](https://github.com/ogygiajs/ogygia/pull/2387) [`0dab514`](https://github.com/ogygiajs/ogygia/commit/0dab514641c64d1a49f589babac350ab2212090e) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region a remote call renders now looks its page up only when its tree reads `page.data`, `page.params` or `page.route`, or the call passes it code.

- [#2376](https://github.com/ogygiajs/ogygia/pull/2376) [`f5c87ae`](https://github.com/ogygiajs/ogygia/commit/f5c87ae9ebb38c39d82f1ec79ff18a80a6a7be99) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A remote seed holding a transportable class that did not load now fails only that query's value, instead of dropping every seeded query on the page.

- [#2376](https://github.com/ogygiajs/ogygia/pull/2376) [`f5c87ae`](https://github.com/ogygiajs/ogygia/commit/f5c87ae9ebb38c39d82f1ec79ff18a80a6a7be99) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A woken region taken down because a later render threw now tells the `regionFailed` hook and devtools (`region.hydrate.failed`), as a failed wake does.

- [#2416](https://github.com/ogygiajs/ogygia/pull/2416) [`c899d8b`](https://github.com/ogygiajs/ogygia/commit/c899d8bd70f035b3fbf574e71c32474dd7e460ef) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A router navigation whose page restorer takes over 3 seconds, or fails to load, now becomes a full page load rather than hanging.

- [#2396](https://github.com/ogygiajs/ogygia/pull/2396) [`fc8021e`](https://github.com/ogygiajs/ogygia/commit/fc8021e33f0d177220841e9c9b8dbf0fcbbb7b12) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Search text now drops an inline svg's `<style>` and `<script>` text and keeps its `<title>` and CDATA words.

- [#2361](https://github.com/ogygiajs/ogygia/pull/2361) [`a058252`](https://github.com/ogygiajs/ogygia/commit/a058252edbdaa1da950f4fac81aaab9af6f94645) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A server-delta router fetch (`router: { serverDelta: true }`) is marked as not the whole document, so postrender never stores the partial render and serves it to a full page load.

- [#2524](https://github.com/ogygiajs/ogygia/pull/2524) [`0b45173`](https://github.com/ogygiajs/ogygia/commit/0b45173bde615a2695293fc49b60828bdf46d6fc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The server build marks compiled snippets, implicit children and `createRawSnippet`, so empty snippets cross and a plain function prop, or a snippet precompiled in a package's `.js`, is refused without running.

- [#2524](https://github.com/ogygiajs/ogygia/pull/2524) [`0b45173`](https://github.com/ogygiajs/ogygia/commit/0b45173bde615a2695293fc49b60828bdf46d6fc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A store refused for its own methods now reports `store_method_cannot_cross`, naming the island, the prop and the method, instead of a snippet error that dropped the method.

- [#2376](https://github.com/ogygiajs/ogygia/pull/2376) [`f5c87ae`](https://github.com/ogygiajs/ogygia/commit/f5c87ae9ebb38c39d82f1ec79ff18a80a6a7be99) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A streamed page value holding a transportable class now loads that class before it resolves, and a class that cannot load fails only where its value is read.

- [#2376](https://github.com/ogygiajs/ogygia/pull/2376) [`f5c87ae`](https://github.com/ogygiajs/ogygia/commit/f5c87ae9ebb38c39d82f1ec79ff18a80a6a7be99) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A streamed page value that arrives after a navigation swapped its page out is no longer decoded: it loads none of its classes and says nothing (not even a dev warning) on the page now on screen.

- [#2413](https://github.com/ogygiajs/ogygia/pull/2413) [`96cb48c`](https://github.com/ogygiajs/ogygia/commit/96cb48c7fb44985d092d3d6e570c8bd0473f647e) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A comment the markup never closes, such as `<!--` or `<?x` near the end, is now read as running to the end, as the browser reads it, instead of as text.

- [#2376](https://github.com/ogygiajs/ogygia/pull/2376) [`f5c87ae`](https://github.com/ogygiajs/ogygia/commit/f5c87ae9ebb38c39d82f1ec79ff18a80a6a7be99) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In dev, a page value holding a transportable class that no region imports now says `transportable_class_missing` once, instead of failing quietly where it is read.

- [#2376](https://github.com/ogygiajs/ogygia/pull/2376) [`f5c87ae`](https://github.com/ogygiajs/ogygia/commit/f5c87ae9ebb38c39d82f1ec79ff18a80a6a7be99) Thanks [@PuruVJ](https://github.com/PuruVJ)! - On WebKit, a lazy file the server answers with a 404 on its retry no longer leaves the loader stuck or asks for a reload: it fails for that file only, as on Chromium and Firefox.

- [#2389](https://github.com/ogygiajs/ogygia/pull/2389) [`dc3732f`](https://github.com/ogygiajs/ogygia/commit/dc3732fe1f67e124b4d7a78854c21fd865ed562f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Form continuity never keeps a file input, so a chosen file no longer makes the restore throw and leave the fields after it blank.

- [#2389](https://github.com/ogygiajs/ogygia/pull/2389) [`dc3732f`](https://github.com/ogygiajs/ogygia/commit/dc3732fe1f67e124b4d7a78854c21fd865ed562f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Form continuity files saved fields under the page's path and query, as the router names a page, so `/search?q=a` and `/search?q=b` no longer share fields, and a navigation that redirects restores the fields of the page it lands on.

- [#2389](https://github.com/ogygiajs/ogygia/pull/2389) [`dc3732f`](https://github.com/ogygiajs/ogygia/commit/dc3732fe1f67e124b4d7a78854c21fd865ed562f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Form continuity gives a saved value back only to the same kind of field it came from, so text saved from an input never changes a button's label or a checkbox that now stands in its place.

- [#2356](https://github.com/ogygiajs/ogygia/pull/2356) [`24c67d6`](https://github.com/ogygiajs/ogygia/commit/24c67d66d5243dab4b5e93c08a467733566ca34e) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Form continuity now never saves or restores a secret, such as a password, hidden, one-time-code or card field, or a field with `autocomplete` turned off.

- [#2389](https://github.com/ogygiajs/ogygia/pull/2389) [`dc3732f`](https://github.com/ogygiajs/ogygia/commit/dc3732fe1f67e124b4d7a78854c21fd865ed562f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Form continuity no longer saves a page whose select was never touched, so untouched filters no longer push out the fields a visitor really typed, and a multiple select comes back with every option chosen.

- [#2549](https://github.com/ogygiajs/ogygia/pull/2549) [`0aadc19`](https://github.com/ogygiajs/ogygia/commit/0aadc19bf72cae53e5db48ee1360a4cebcc644b9) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A function a region prop held where it used to be dropped (on a built-in subclass, under a hidden or symbol key, or inside a Map, a Set or another realm's object) is now refused, naming the prop.

- [#2517](https://github.com/ogygiajs/ogygia/pull/2517) [`a973a1a`](https://github.com/ogygiajs/ogygia/commit/a973a1a5433f73d5dcadb9eb0d7190807fe768d8) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A client navigation no longer adopts a refresh, CSP or cookie meta, a `<base>` or a runtime script that sits inside a next page's head element, such as its `<noscript>`.

- [#2574](https://github.com/ogygiajs/ogygia/pull/2574) [`91f4cc3`](https://github.com/ogygiajs/ogygia/commit/91f4cc3b19cde4a31d3a0252ddad903ee2000407) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A held region a remote call returns, awaited or not, now brings the `page.data` keys its own island reads, so with `datashake()` it hydrates with its page's data instead of `undefined`.

- [#2579](https://github.com/ogygiajs/ogygia/pull/2579) [`1277054`](https://github.com/ogygiajs/ogygia/commit/1277054759406a5d30dffa479bb083018a975cfa) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A kept region whose answer lands while a client navigation swaps the page now paints with the sheets that answer brought, instead of unstyled.

- [#2370](https://github.com/ogygiajs/ogygia/pull/2370) [`5f4293f`](https://github.com/ogygiajs/ogygia/commit/5f4293f165d61b0ad3771281c14246eb1b9f6d98) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region on a `csr = false` page whose app sets no public env variable now reads an empty env without a `kit_env_missing` warning: the server writes the empty env as its answer.

- [#2370](https://github.com/ogygiajs/ogygia/pull/2370) [`5f4293f`](https://github.com/ogygiajs/ogygia/commit/5f4293f165d61b0ad3771281c14246eb1b9f6d98) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The `kit_env_missing` and `kit_env_unshipped` messages also name SvelteKit 2's `$env/dynamic/public`.

- [#2579](https://github.com/ogygiajs/ogygia/pull/2579) [`1277054`](https://github.com/ogygiajs/ogygia/commit/1277054759406a5d30dffa479bb083018a975cfa) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A sheet a region answer brings for the head now leaves on a client navigation to a page no region of which uses it, so it no longer styles the next page.

- [#2504](https://github.com/ogygiajs/ogygia/pull/2504) [`e968c94`](https://github.com/ogygiajs/ogygia/commit/e968c947b453d7037a225a23c458c445edba7d4d) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A live snippet a plain component forwards into a server region now renders in the region's answer, with the page data it reads, instead of rendering empty.

- [#2528](https://github.com/ogygiajs/ogygia/pull/2528) [`ee67d2e`](https://github.com/ogygiajs/ogygia/commit/ee67d2e84868cb420df7822bfb12ec9f2367b4c5) Thanks [@PuruVJ](https://github.com/PuruVJ)! - After a client navigation, a streamed page's late chunks are in their slots before any element around them first connects, as on a full load.

- [#2390](https://github.com/ogygiajs/ogygia/pull/2390) [`a616a08`](https://github.com/ogygiajs/ogygia/commit/a616a08805fdf1ebcfc95225b877d8c2dfe79ddf) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `import.meta.og.store` now has a type, so a strict app that uses it passes `svelte-check` and `tsc`.

- [#2332](https://github.com/ogygiajs/ogygia/pull/2332) [`c579ea1`](https://github.com/ogygiajs/ogygia/commit/c579ea1dad72f09c03a416beb6bcd6e73e7c1432) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A client navigation to a page whose runtime script sits at another address no longer adds a second runtime script to the head.

- [#2399](https://github.com/ogygiajs/ogygia/pull/2399) [`abc9bc6`](https://github.com/ogygiajs/ogygia/commit/abc9bc6764b23e74f6510d26e9ee5e6bd7a6faa2) Thanks [@PuruVJ](https://github.com/PuruVJ)! - With `router: false`, `invalidateAll()` and a remote `form()`'s refresh now update `page.data`; a refresh whose page cannot be merged reloads it, and one that cannot fetch the page says `soft_refresh_failed`.

- [#2332](https://github.com/ogygiajs/ogygia/pull/2332) [`c579ea1`](https://github.com/ogygiajs/ogygia/commit/c579ea1dad72f09c03a416beb6bcd6e73e7c1432) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In dev and rules builds, `rule_head_adopted` now also reports a runtime script that came into the head after the first document, so a page that ends up with two runtime scripts is caught instead of passing quietly.

- [#2528](https://github.com/ogygiajs/ogygia/pull/2528) [`ee67d2e`](https://github.com/ogygiajs/ogygia/commit/ee67d2e84868cb420df7822bfb12ec9f2367b4c5) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island inside another island's slot that woke before its host no longer fails to hydrate when the host shows that slot again.

- [#2475](https://github.com/ogygiajs/ogygia/pull/2475) [`188db74`](https://github.com/ogygiajs/ogygia/commit/188db74bb67cfb6f5b8fed45dfe79a2f8dbf9887) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region that shows only text, when the app moves it on the page, now wakes on time where it lands instead of waiting on the box it left.

- [#2511](https://github.com/ogygiajs/ogygia/pull/2511) [`58bc425`](https://github.com/ogygiajs/ogygia/commit/58bc425faa9badd15366d2efb01f5b02709562b0) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region that draws only text now wakes on time when the app changes any attribute of a box-less wrapper around it, or of an element above the box that holds its text.
- Updated dependencies [[`db1aa1f`](https://github.com/ogygiajs/ogygia/commit/db1aa1fbe8e580591624c4a40daf153ef49936a0), [`7829e9b`](https://github.com/ogygiajs/ogygia/commit/7829e9b64ac0e43c65f3ecac5a4ea2bdadc6f54c), [`9eb0b4a`](https://github.com/ogygiajs/ogygia/commit/9eb0b4a3cb1bf4d0d9962d4f06057e768161f64d), [`e859667`](https://github.com/ogygiajs/ogygia/commit/e859667b209e3153c8d0f295caf8698814f17600)]:
  - @ogygia/machine@0.18.0

## 0.17.1

### Patch Changes

- [#2295](https://github.com/ogygiajs/ogygia/pull/2295) [`1b353bf`](https://github.com/ogygiajs/ogygia/commit/1b353bfacf5c46e73cbde52cf50d0dfdbdf75030) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A transportable class in the page seed or a provided context whose module fails to load is now tried again by the page (on its backoff, waiting for the network while offline) and, once given up, said once by each page that reads it while every region wakes with that value missing, instead of the value being quietly lost for the whole page.

- [#2295](https://github.com/ogygiajs/ogygia/pull/2295) [`1b353bf`](https://github.com/ogygiajs/ogygia/commit/1b353bfacf5c46e73cbde52cf50d0dfdbdf75030) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `transportable_class_missing` now says, for any decode that meets a class whose module did not load, that the module did not load and its value was not read (and for a page's give-up, whether the download got no response, got an answer, or failed in a way its loader cannot tell), instead of asking to import the class as a value.
- Updated dependencies []:
  - @ogygia/machine@0.17.1

## 0.17.0

### Patch Changes

- [#2269](https://github.com/ogygiajs/ogygia/pull/2269) [`dd05640`](https://github.com/ogygiajs/ogygia/commit/dd05640f971dbc2ce010f9b588369ac8df109d2e) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The editor hovers on the region handle and the region transport show the imports an app writes (`ogygia.handle()` from `ogygia/server`, `ogygia.transport` from `ogygia`) in place of `ogygiaHandle` and `ogygiaTransport`, which ogygia no longer exports.

- [#2264](https://github.com/ogygiajs/ogygia/pull/2264) [`081c5d8`](https://github.com/ogygiajs/ogygia/commit/081c5d80705728fe847bf1da0ae3be20dffa6787) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page with an element whose `id` (or a form's, img's, embed's or object's `name`) is one of the data ogygia keeps on the window, such as `<div id="__og_sheets">` or `<div id="__og_rendered">`, no longer stops the restorer, an answer's restore, the morph or the devtools' read of the restore log with a `TypeError`, in browsers and in DOMs that make such an element the window's own property (happy-dom): that data is read only as the window's own property, and only when it has its expected shape.

- [#2264](https://github.com/ogygiajs/ogygia/pull/2264) [`081c5d8`](https://github.com/ogygiajs/ogygia/commit/081c5d80705728fe847bf1da0ae3be20dffa6787) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page with an element whose `id` (or a form's, img's, embed's or object's `name`) is one of ogygia's page hooks, such as `<div id="__og_carry">`, no longer breaks the morph, a navigation, an answer's parse or the restorer with `TypeError: … is not a function`: a hook is called only when it is a function.

- [#2264](https://github.com/ogygiajs/ogygia/pull/2264) [`081c5d8`](https://github.com/ogygiajs/ogygia/commit/081c5d80705728fe847bf1da0ae3be20dffa6787) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page with a form named `__ogygia` that has a control named `v` (or any page element named `__ogygia`) no longer stops the runtime's boot, or a Kit page's app, with `TypeError: … add is not a function`: the version goes on `window.__ogygia.v` only when that is the window's own object holding a Set, and is written there fresh otherwise.
- Updated dependencies []:
  - @ogygia/machine@0.17.0

## 0.16.5

### Patch Changes

- [#2288](https://github.com/ogygiajs/ogygia/pull/2288) [`92391b8`](https://github.com/ogygiajs/ogygia/commit/92391b885308154a898bc49172278ea1a2fe60ef) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region whose transportable class module fails to download while the browser is online now tries again after 0.5 s and 1 s, as its island code does, instead of staying asleep until a reload; a class module the server answered for (a 404) still gives up at once, and once its tries run out the region says `transportable_class_missing` once, as before, with the failed download as its cause.
- Updated dependencies []:
  - @ogygia/machine@0.16.5

## 0.16.4

### Patch Changes

- [#2276](https://github.com/ogygiajs/ogygia/pull/2276) [`3e0a3af`](https://github.com/ogygiajs/ogygia/commit/3e0a3af5b6082a36f02dfb449a1d90a65bc6baf4) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region whose island code fails to download while the browser is online (for example just after Wi-Fi comes back and `online` fires) now tries again after 0.5 s and 1 s, as a hole's fetch does, instead of staying asleep until a reload; once its tries run out it says `island_load_failed` as before.
- Updated dependencies []:
  - @ogygia/machine@0.16.4

## 0.16.3

### Patch Changes

- Updated dependencies []:
  - @ogygia/machine@0.16.3

## 0.16.2

### Patch Changes

- Updated dependencies []:
  - @ogygia/machine@0.16.2

## 0.16.1

### Patch Changes

- [#2192](https://github.com/ogygiajs/ogygia/pull/2192) [`df5ae7b`](https://github.com/ogygiajs/ogygia/commit/df5ae7b96600f838216bf6a819103a340baa164b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - On SvelteKit 3, a region on a `csr = false` page that imports `$app/env/public` now hydrates and reads its dynamic public variables (`static: false`), in a build and in `vite dev`, in `vite dev` also when every variable is static ([#2177](https://github.com/ogygiajs/ogygia/issues/2177)), on streamed pages and on server-router pages, where it threw on import before. An island the server renders later (a `defer` hole, a remote call's region) or one a prefetch loads ahead of its page (a hover preload, on by default in Kit's `app.html`, or the router's) reads an empty env and warns `kit_env_missing` instead of throwing; carrying the env there is [#2219](https://github.com/ogygiajs/ogygia/issues/2219). A federated peer's region on the host's page reads an empty env and warns `kit_env_missing`, never the host app's values, unless the peer has the host's package name, `paths.base` and app dir and either pins the same `version.name` or is built in the same process ([#2221](https://github.com/ogygiajs/ogygia/issues/2221)). Apps are told apart only by those values, never by their source; the identity each page carries is a short digest of them, so a guess at the package name can be checked against it; an app whose `version.name` ogygia cannot read (no `sveltekit()` plugin in its Vite config) warns `kit_env_version_unread`.

- [#2192](https://github.com/ogygiajs/ogygia/pull/2192) [`df5ae7b`](https://github.com/ogygiajs/ogygia/commit/df5ae7b96600f838216bf6a819103a340baa164b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The SPA router no longer keeps the last page's marked side channel in the head (a server-router page's page seed or Kit env) when the next page carries one with the same text, so the next page's islands read their own page's channel.
- Updated dependencies []:
  - @ogygia/machine@0.16.1

## 0.16.0

### Patch Changes

- [#2161](https://github.com/ogygiajs/ogygia/pull/2161) [`c109084`](https://github.com/ogygiajs/ogygia/commit/c1090845d74defac73935634c65c90571a9aee44) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Island code no longer waits up to 2.5 s for a priority image preload that carries both `href` and `imagesrcset` when the browser fetched one of its `imagesrcset` candidates (a cached hero on a repeat visit, for example): any candidate, or the `href`, counts as the preload's download. A candidate whose URL holds commas (an image CDN link such as `/cdn-cgi/image/width=640,height=360/…`) is read as one URL.

- [#2161](https://github.com/ogygiajs/ogygia/pull/2161) [`c109084`](https://github.com/ogygiajs/ogygia/commit/c1090845d74defac73935634c65c90571a9aee44) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A new dev and e2e rule, `rule_transition_name_unique`: two rendered elements on a page with one inline `view-transition-name` (two `<Img morph>` of one source, say) are reported with a code, since the browser then skips the whole view transition without a word. The rule runs in browsers without `checkVisibility` too (Safari before 17.4).
- Updated dependencies []:
  - @ogygia/machine@0.16.0

## 0.15.1

### Patch Changes

- Updated dependencies [[`617b3c7`](https://github.com/ogygiajs/ogygia/commit/617b3c74f1ac68adfe5598e664fbc5adba3a0689)]:
  - @ogygia/machine@0.15.1

## 0.15.0

### Minor Changes

- [#2189](https://github.com/ogygiajs/ogygia/pull/2189) [`9c12103`](https://github.com/ogygiajs/ogygia/commit/9c12103b2ba2a63328716420da98c71c62b1b386) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A smaller boot and a faster server: the compiler now builds each page's runtime with only the features its regions use, so a static page's boot is about 28% smaller (brotli), a plain server's output about 25% smaller, server requests do about half the work, plain servers answer about 20% more requests a second, and router navigations are about 30% faster.

## 0.14.4

### Patch Changes

- [#2146](https://github.com/ogygiajs/ogygia/pull/2146) [`cefa0ea`](https://github.com/ogygiajs/ogygia/commit/cefa0ea6d8fee7374345883f6a4dfedd939afbc6) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Island code no longer waits up to 2.5 s for a critical preload that already arrived on a page whose browser resource timeline had filled (250 entries): the runtime keeps its own record of finished downloads.

## 0.14.3

### Patch Changes

- [#2124](https://github.com/ogygiajs/ogygia/pull/2124) [`d0813df`](https://github.com/ogygiajs/ogygia/commit/d0813dfbaee42678fc8bc45eeb0e3585e9879e89) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region or page update whose markup carries an attribute name the HTML parser accepts but older browsers' `setAttribute` refuses (`@click`, `:class`, a name that starts with `-`) now applies in full instead of throwing partway through.

## 0.14.1

### Patch Changes

- [#2094](https://github.com/ogygiajs/ogygia/pull/2094) [`4589eb6`](https://github.com/ogygiajs/ogygia/commit/4589eb6520d38f6df956168ea816dd5508893a0e) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In dev, a new element the router or a region update copies in that loses its closed declarative shadow root (`<template shadowrootmode="closed">`) now warns with `closed_shadow_root_lost` and the ways around it, instead of losing the root without a word.

- [#2068](https://github.com/ogygiajs/ogygia/pull/2068) [`1c2b59c`](https://github.com/ogygiajs/ogygia/commit/1c2b59c38a6120b62e308809ce99877b4a774080) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A client navigation now puts the next page's own inline `<style>` or inline `<script>` in the head when it differs from the last page's only after its first 48 characters; before, the last page's node was kept, so the page could show with the wrong styles.

- [#2069](https://github.com/ogygiajs/ogygia/pull/2069) [`efe9312`](https://github.com/ogygiajs/ogygia/commit/efe931292feba10a6970203f3a051296496ad654) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole given a snippet prop and rebuilt in the browser (after Kit gives up hydrating) keeps the address the server gave it, instead of warning `hole_without_address` and never loading. Both legs now freeze a snippet to the same HTML: Svelte's server HTML without its hydration markers, which also makes a frozen snippet a little smaller in the page.

- [#2096](https://github.com/ogygiajs/ogygia/pull/2096) [`e75ded2`](https://github.com/ogygiajs/ogygia/commit/e75ded2e948e9627c5f3b6495a223d85fa7d794e) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A template element beside an `{@html}` that a third-party script edits before the island wakes is now put back from the server markup, instead of the island throwing its hydration away; server HTML now carries a small `<!--@html-->` marker at the start of such `{@html}` content.

- [#2095](https://github.com/ogygiajs/ogygia/pull/2095) [`b4fc8d9`](https://github.com/ogygiajs/ogygia/commit/b4fc8d91421ade0385310f3d2d9704597b6424b7) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A remote query made outside any island (a click handler, a module's top level) right after the island that used the same query left the page now gets fresh data, not an empty answer.

- [#2102](https://github.com/ogygiajs/ogygia/pull/2102) [`86b82e6`](https://github.com/ogygiajs/ogygia/commit/86b82e6f9bb5f2d795a371e1faa0cb537ef0f913) Thanks [@PuruVJ](https://github.com/PuruVJ)! - When a third party puts an element into a sleeping island, the click that wakes it now still counts: the wake keeps every element after the inserted one (custom elements are no longer connected twice), and the replayed click, typed values and focus go to the element itself instead of to whatever now sits at its old position.

## 0.14.0

### Minor Changes

- [#1680](https://github.com/ogygiajs/ogygia/pull/1680) [`9fb9b44`](https://github.com/ogygiajs/ogygia/commit/9fb9b4426c68652eecd37acafda05870b31063b0) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `import.meta.og.asRegion` is gone from the `import.meta.og` types too, so editors flag a leftover call before the build does: mark the import itself instead (`import { Header as H } from '@design/system' with { wake: 'load' }`).

- [#1357](https://github.com/ogygiajs/ogygia/pull/1357) [`55e05d4`](https://github.com/ogygiajs/ogygia/commit/55e05d48c2f6f811c8d6ee1fbd8656d06d64c5d3) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `import.meta.og.bake` moves to its own package: install `@ogygia/bake`, list `bake()` beside `ogygia()`, and reference `@ogygia/bake/types`; without the plugin a bake call fails the build with `macro_needs_plugin`.

- [#508](https://github.com/ogygiajs/ogygia/pull/508) [`eae1add`](https://github.com/ogygiajs/ogygia/commit/eae1add17f6b2767ef375761b0019873158eaf7f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Breaking: the barrel rewrite is a plugin now, `barrels()` from `@ogygia/barrels`, listed beside `ogygia()` (`plugins: [ogygia(), barrels(), sveltekit()]`) with the same options. Use it in place of `ogygia({ barrels })`, which is a build error (`barrels_option_removed`) that names it; `debarrel()`, `DebarrelOptions` and `DebarrelMatcher` are gone from `ogygia/vite`.

- [#532](https://github.com/ogygiajs/ogygia/pull/532) [`b011a71`](https://github.com/ogygiajs/ogygia/commit/b011a71bce244dc521383e1e019080928e94a271) Thanks [@PuruVJ](https://github.com/PuruVJ)! - - `@ogygia/core`, `ogygia`: breaking (internal paths only): `ogygia/internal/region-core` is gone, and `ogygia/internal/compiler` no longer exports `set_parser` or takes a `pathModule` option; they existed only to run the compiler in a browser. Import `region` and `isRegion` from `ogygia`. Build output is unchanged.

- [#533](https://github.com/ogygiajs/ogygia/pull/533) [`49ff074`](https://github.com/ogygiajs/ogygia/commit/49ff074bc20128e9b7aadc5c98922dcecd136617) Thanks [@PuruVJ](https://github.com/PuruVJ)! - - `@ogygia/compiler`: new package, ogygia's compiler and its Vite plugin: `@ogygia/compiler` (the compiler), `@ogygia/compiler/vite` (`ogygia()`, `definePlugin`) and `@ogygia/compiler/ids`. It uses core only through `@ogygia/core/contract`; core never depends on it.
  - `@ogygia/core`: breaking: the `@ogygia/core/vite`, `@ogygia/core/internal/compiler` and `@ogygia/core/internal/compiler-ids` import paths are gone. Import from `ogygia/vite` (or `@ogygia/compiler/vite`), `@ogygia/compiler` and `@ogygia/compiler/ids` instead; the names are the same.
  - `@ogygia/core`: the types of the `ogygia:*` virtual modules and the build's switches are named in core (`@ogygia/core/contract`), so core's own types no longer reach into the compiler.
  - `ogygia`: `ogygia/vite`, `ogygia/internal/compiler` and `ogygia/internal/compiler-ids` re-export `@ogygia/compiler`; apps change nothing.
  - `@ogygia/barrels`, `@ogygia/cli`, `@ogygia/content`, `@ogygia/devtools`, `@ogygia/federation`, `@ogygia/flags`, `@ogygia/postrender`, `@ogygia/router`: they take `definePlugin` and the compiler from `@ogygia/compiler`, a new peer dependency (`ogygia` brings it).

- [#1684](https://github.com/ogygiajs/ogygia/pull/1684) [`22e276e`](https://github.com/ogygiajs/ogygia/commit/22e276e626a3dc744c76f4f61fbc7aa6bc57990b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `createContext`'s old callable form is removed: no `theme('dark')` `<Provide>` entry, no `theme.get()`, no `theme.key` and no default argument. Destructure `const [getTheme, setTheme, hasTheme] = createContext<Theme>('theme')`, call the setter above, and ask `hasTheme()` where you used a default.

- [#1541](https://github.com/ogygiajs/ogygia/pull/1541) [`1a475de`](https://github.com/ogygiajs/ogygia/commit/1a475ded9ab584daecf49b180438ce4f4df02d8b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `createContext<T>(name)` from `ogygia` now returns Svelte's `[get, set, has]` shape, keyed by `Symbol.for(name)` so the value reaches every region in the browser (`const [getRuntime, setRuntime] = createContext<AppRuntime>('app-runtime')`).

- [#1878](https://github.com/ogygiajs/ogygia/pull/1878) [`6ebfbd9`](https://github.com/ogygiajs/ogygia/commit/6ebfbd9c7ea739b4dcb4e6c3fd48c1ac5f68b6a0) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A bare snippet now freezes through a tiny component (`{@render snippet()}`) rendered by Svelte's public `render()`, instead of a hand-written copy of Svelte's private server component shape. Frozen snippet HTML gains one empty marker (`<!---->`) at its end, so frozen snippets' ids, island fingerprints, freeze keys and ETags change once on upgrade.

- [#1870](https://github.com/ogygiajs/ogygia/pull/1870) [`97bec00`](https://github.com/ogygiajs/ogygia/commit/97bec00f7677463a67e04094c4e1e61f0309f2f1) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In an app without Svelte's async mode, a `<Region of={promise}>` whose promise rejects now sends the error to the nearest `<svelte:boundary>`, as async mode does. Before, the error was an unhandled rejection no boundary could catch. With no boundary, the page still gets the promise's own error as an unhandled rejection; a region that left the page before its promise failed reports nothing.

- [#527](https://github.com/ogygiajs/ogygia/pull/527) [`a4f938a`](https://github.com/ogygiajs/ogygia/commit/a4f938aaffcc84a84c167bbade1de60ca93a3189) Thanks [@PuruVJ](https://github.com/PuruVJ)! - - `@ogygia/insights`: new package, the analysis engine the devtools dock, the profiler's report and `@ogygia/testing` share (what the browser measured, turned into findings).
  - `@ogygia/core`: breaking: the `@ogygia/core/insights` import path is gone. Install `@ogygia/insights` and import from it instead; the names are the same.

- [#762](https://github.com/ogygiajs/ogygia/pull/762) [`99ceeb4`](https://github.com/ogygiajs/ogygia/commit/99ceeb47dc9e7abeccad6b7ceaf7d9053307ce13) Thanks [@PuruVJ](https://github.com/PuruVJ)! - core: the `import.meta.og.*` macros, `bake` above all, work only in the app's own source and in files a package lists in `ogygia.files`; an installed file outside that list that uses one fails the build with `macro_outside_app`, and its `bake` function never runs

- [#1354](https://github.com/ogygiajs/ogygia/pull/1354) [`53e96f0`](https://github.com/ogygiajs/ogygia/commit/53e96f00b653f74efa8850eb9cce740eb3f9b5fe) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A named import takes the region mark, in `.svelte`, `.ts` and `.js`, and replaces `import.meta.og.asRegion`, which is now a build error (`as_region_removed`) that prints the import to write. Before: `import { Search } from '@ogygia/content'; const SearchBox = import.meta.og.asRegion(Search, { wake: 'idle' });` After: `import { Search as SearchBox } from '@ogygia/content' with { wake: 'idle' };`. One `with` covers every name in its import; a marked name used as anything but a component, and a mark on a namespace, type-only or bare import, fail the build with a code.

- [#1838](https://github.com/ogygiajs/ogygia/pull/1838) [`9c6692d`](https://github.com/ogygiajs/ogygia/commit/9c6692d4d39eb824a3af756d7e461b3dd1b8f0a9) Thanks [@PuruVJ](https://github.com/PuruVJ)! - During an upgrade from 0.12.x, an old page's deferred regions are now refused by the new server, so they keep their fallback until the visitor reloads the page. Before, the new server answered them and they hydrated wrong (the old runtime loaded the new build's island and it failed). The refusal is `x-ogygia-deny: shape` for any region URL minted before capability v3: a single request, a renewal and a batch alike.

- [#693](https://github.com/ogygiajs/ogygia/pull/693) [`b0a4f0e`](https://github.com/ogygiajs/ogygia/commit/b0a4f0ec367fb7742c8a3d30da6d18e1db201dbc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `region(C, props, { version })` in `@ogygia/core`: when two answers for the same held region reach the browser (two commands that both return it), the one with the newer data version stays on screen, whichever arrived last.

- [#1908](https://github.com/ogygiajs/ogygia/pull/1908) [`f725fef`](https://github.com/ogygiajs/ogygia/commit/f725fefb1d696c7c92295613d7788133574175f5) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A new client hook, `reloadNeeded({ url, error, regions })`, fires once per page when a chunk can load only after a reload, at the same moment the page says `chunk_reload_needed`. This happens when a download it needs failed (a dropped connection mid-load) and the browser keeps that failure for the page's life. `regions` are the regions whose own file the chunk is, so an app can offer the reload. A page with no subscriber carries none of its code.

- [#711](https://github.com/ogygiajs/ogygia/pull/711) [`41f5eec`](https://github.com/ogygiajs/ogygia/commit/41f5eec0c4cffef76bb47d6972035ba7addf0926) Thanks [@PuruVJ](https://github.com/PuruVJ)! - breaking: a remote function's argument sent from the browser must be plain data. The server now refuses an argument that holds an ogygia value (a region, a snippet, a function, a wired class instance, a store or a derived store) with a 400 and `remote_arg_not_data`, and runs nothing. Values the server sends to the browser are unchanged.

- [#528](https://github.com/ogygiajs/ogygia/pull/528) [`9201d45`](https://github.com/ogygiajs/ogygia/commit/9201d457b41f0fce8a5e3fccf744ff5a1e7da50f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - - `@ogygia/core`, `ogygia`: breaking: the internal `internal/compiler-browser` and `internal/compiler-browser-full` import paths are gone. The compiler runs in Node only; use `@ogygia/core/internal/compiler` there.
  - `@ogygia/cli`: breaking: the `ogygia mcp` server no longer has the `ogygia_observatory` tool; the Observatory it linked to is gone.
  - `@ogygia/content`: its macros and markdown pipeline read the compiler through `@ogygia/core/internal/compiler` and Node's own `fs`, `path` and `crypto`.

- [#1707](https://github.com/ogygiajs/ogygia/pull/1707) [`b20ae04`](https://github.com/ogygiajs/ogygia/commit/b20ae049ea45cf56581becb1f7a7e95bbaa6f029) Thanks [@PuruVJ](https://github.com/PuruVJ)! - - breaking: an app's own pass over the HTML ogygia sends is the new `@ogygia/rewrite` package. `ogygia.handle({ transform })` now throws `handle_transform_moved`; list `rewrite()` (from `@ogygia/rewrite/vite`, no options) beside `ogygia()`, and put a `rewrite()` handle before `ogygia.handle()` in `sequence()`. `ogygia/markup` is removed, and `scanRegions` / `liftRegions` / `restoreRegions` leave `ogygia/server`.
  - `@ogygia/rewrite`: `rewrite({ match, render })` renders only the outermost custom elements `match` picks (a tag prefix, a list of tags, or a test), in one `render(elements, ctx)` call per chunk of the page and per region answer, so a streamed page keeps streaming and its later chunks are rendered too.
  - `@ogygia/rewrite`: each element `render` gets has ogygia's marks numbered from 0, so a cache can key on its bytes; equal elements in one call are rendered once.
  - `@ogygia/rewrite`: `ctx` carries `kind`, `csr`, `url`, `event` and `signal`, an AbortSignal that fires when the request is cancelled.
  - `@ogygia/rewrite`: a render's `sheets` go out once per key per response, into the head while it is open and inline before the first element that needs them after.
  - `@ogygia/rewrite`: a failed batch is retried one element at a time; an element that still fails, drops ogygia's marks, or returns HTML that does not close what it opens goes out as ogygia rendered it, with a warning in every build (`rewrite_element_failed`, `rewrite_marks_lost`), never thrown.
  - `@ogygia/rewrite`: an element split across streamed chunks goes out unrendered, said in dev (`rewrite_element_split`).
  - `@ogygia/rewrite`: several rewrites in `sequence()` run in order on one marking of the HTML; one listed after `ogygia.handle()` throws `rewrite_after_ogygia`, and a rewrite without the plugin throws `rewrite_plugin_missing`.
  - `@ogygia/rewrite`: `rewrite({ page })` rewrites the whole document (held until its last chunk) or region answer, says `rewrite_page_failed` when it throws (thrown in dev), and has `.html(str)` for a plain string.
  - `@ogygia/rewrite`: `.check(html, { kind, csr })` runs the whole round trip on one piece of markup for a test, listing failures and, with a DOM, every restored element that differs from Svelte's.
  - `@ogygia/rewrite`: a page where nothing was restored ships no restorer, and each streamed chunk that restored something ends with one short restore call.
  - `@ogygia/devtools`: the profiler reads a page's regions itself and no longer depends on `@ogygia/rewrite`.

- [#516](https://github.com/ogygiajs/ogygia/pull/516) [`368b1da`](https://github.com/ogygiajs/ogygia/commit/368b1da8008b4dd1e44790fc8146a230f2d2da07) Thanks [@PuruVJ](https://github.com/PuruVJ)! - - `@ogygia/core`, `ogygia`: breaking: `SharedState` is no longer exported from `ogygia` or `@ogygia/core`. Import it from `@ogygia/federation/shared` instead; it works the same.
  - `@ogygia/federation`: `SharedState` (state shared across separate builds on one page) is exported from `@ogygia/federation/shared`.

- [#1688](https://github.com/ogygiajs/ogygia/pull/1688) [`0602ba2`](https://github.com/ogygiajs/ogygia/commit/0602ba20ede0cf5d4ea444e05bb6351f6fad6ac1) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The build no longer appends a registration call after each exported `createContext(...)`, and the no-op `__tag_context` it called is gone from `ogygia` and `ogygia/internal`: a module that exports only contexts is left exactly as written. Rebuild any package that shipped already-transformed output.

- [#1842](https://github.com/ogygiajs/ogygia/pull/1842) [`b6b930e`](https://github.com/ogygiajs/ogygia/commit/b6b930e1d4620e543965b187e47a4b059fd62718) Thanks [@PuruVJ](https://github.com/PuruVJ)! - These methods are now typed as function properties, so passing one on by itself (`const { handle } = router`) type-checks under `unbound-method`; none of them used `this`. A method type was bivariant in its parameters and a function property is checked strictly, so code that assigned a narrower function to one of them may now need its parameter types widened. The changed types: `ogygiaTransport.Region.encode` / `.decode` and the ref entry's `encode` / `decode` (`@ogygia/core`), `CapabilitySigner.sign` / `.verify` (`@ogygia/core`), `Router.handle` (`@ogygia/router`), `Signer.sign` / `.verify` and `Staging.discard` (`@ogygia/machine`).

### Patch Changes

- [#1848](https://github.com/ogygiajs/ogygia/pull/1848) [`558b9a9`](https://github.com/ogygiajs/ogygia/commit/558b9a9ed5e190e8ac67272e8e1c154f1c628442) Thanks [@PuruVJ](https://github.com/PuruVJ)! - On SvelteKit 3, a value of a custom `transport` type now ships in the page seed, the remote seed and a remote call's page facts; before, each dropped it, because ogygia read the transport from Kit's private request state, which Kit 3 no longer keeps it on.

- [#1387](https://github.com/ogygiajs/ogygia/pull/1387) [`d16b921`](https://github.com/ogygiajs/ogygia/commit/d16b9214227ad04ff2228354893637c6cc483b52) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island whose hydration changed only attributes is read as the browser reads its tags: a `>` inside a quoted value no longer cuts the tag, values in any quoting with spaces around `=` and names in any case are compared, and the first of two same-name attributes is the one kept.

- [#1121](https://github.com/ogygiajs/ogygia/pull/1121) [`d61549f`](https://github.com/ogygiajs/ogygia/commit/d61549faa686efd6156bfbf7a9bb5358f13673a8) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/core`: Tag and attribute names read from server HTML are lower-cased the way a browser does it, ASCII letters only, so `data-Äsrc` and `data-äsrc` count as two attributes.
  `@ogygia/federation`: A peer tag with two attributes whose names differ only past ASCII (`data-Äsrc`, `data-äsrc`) now has each value pinned in its own attribute. Before, the first value was written into the second.

- [#1845](https://github.com/ogygiajs/ogygia/pull/1845) [`c61a561`](https://github.com/ogygiajs/ogygia/commit/c61a5613280295484b2d866d443491385c1e1568) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A `wake: 'load'` island whose background start throws is reported (`machine_queue_start_failed`, then the error to the page's error handler), and the starts queued behind it still run in the same background task instead of waiting for another.

- [#1841](https://github.com/ogygiajs/ogygia/pull/1841) [`6e90f0c`](https://github.com/ogygiajs/ogygia/commit/6e90f0c6f7b10cc667627d2bf4aef6366d6483fd) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A held region the server baked with its stylesheet keeps its styles when it repaints with the same sheet (an island that reads the region's query again once it hydrates): the answer's sheet is now linked in the head whenever the head has none, not skipped because the old copy inside the region was still there.

- [#509](https://github.com/ogygiajs/ogygia/pull/509) [`936654e`](https://github.com/ogygiajs/ogygia/commit/936654e2ecf00eb19a830ffb99f5d358395ed053) Thanks [@PuruVJ](https://github.com/PuruVJ)! - - `@ogygia/core`: the dock's `island-barrel` finding says why `barrels()` left the barrel (it runs code of its own, it is a package the plugin does not list, an import of it marks a region, and so on) with the fix for that reason, and names `barrels()` from `@ogygia/barrels` when the app does not list it.
  - `@ogygia/devtools`: the profiler's `island-barrel` warning quotes the same reason, recorded by the build, and its fix names `barrels()` instead of the removed `ogygia({ barrels })`.

- [#1161](https://github.com/ogygiajs/ogygia/pull/1161) [`8644a71`](https://github.com/ogygiajs/ogygia/commit/8644a71edbe3e61de3529d3317148b2401ff13c3) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole batch called off while its body is still arriving (two quick link clicks), or whose body breaks off, now ends quietly: no more "Uncaught (in promise) AbortError" for error monitors to report. Its holes still fetch on their own.

- [#1216](https://github.com/ogygiajs/ogygia/pull/1216) [`0b97707`](https://github.com/ogygiajs/ogygia/commit/0b977071dce937b75f8b5d530f173e2e7673dd2b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Holes fetched in one batch (a client-side navigation) mint their slot ids with their own region id, as a hole fetched on its own does. They shared one unprefixed sequence, so a slotted island in a batched hole could take the page's own slot id and adopt the wrong children.

- [#1695](https://github.com/ogygiajs/ogygia/pull/1695) [`3faef3d`](https://github.com/ogygiajs/ogygia/commit/3faef3d051892e7ff54ae3017480799ba4861ae0) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In dev and rules builds, a batch of holes where one hole skips its page's data and another asks for it no longer breaks `rule_hole_page_read_unpredicted` when the page's data could not be looked up.

- [#679](https://github.com/ogygiajs/ogygia/pull/679) [`79f67f7`](https://github.com/ogygiajs/ogygia/commit/79f67f7cd3e575b4765662f796bec2621df2a3d4) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A batch's answer for a hole that lands after a newer refresh of it no longer paints its older HTML over the refresh.

- [#918](https://github.com/ogygiajs/ogygia/pull/918) [`b9af6be`](https://github.com/ogygiajs/ogygia/commit/b9af6be49a51b56a4afbfb4691689089ec61b6cf) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Holes that start together are batched only with region calls of their own endpoint path; a plugin's hole (a deferred peer widget) goes on its own instead of being posted to the wrong endpoint and refused.

- [#717](https://github.com/ogygiajs/ogygia/pull/717) [`bf92b58`](https://github.com/ogygiajs/ogygia/commit/bf92b58a3cd4106604fc1412cf76b2bc1d4cae39) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A batch of holes is charged to the visitor's render budget once per hole it renders, after that hole's capability verifies, the same as each hole's own request; one call asked twice in a batch renders once. A hole over budget is left out of the batch and fetches on its own.

- [#1451](https://github.com/ogygiajs/ogygia/pull/1451) [`032d21f`](https://github.com/ogygiajs/ogygia/commit/032d21f266dc35a84d1c8febd26afa1adfe016ae) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A request body that breaks off mid-upload is a 400 on the profiler's login and on the federation routes (the exposed table, a thaw notice), not a thrown error and a 500.

- [#442](https://github.com/ogygiajs/ogygia/pull/442) [`95ed95c`](https://github.com/ogygiajs/ogygia/commit/95ed95c9b5fcd3a9c32348ff7e80e782140ce6ab) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `say()` in `@ogygia/machine` says a thing once per key until it recovers, remembering at most 1024 keys; a machine's warn-once and a plugin's `warn` use it, so a long-lived server no longer keeps every distinct warning text.

- [#1114](https://github.com/ogygiajs/ogygia/pull/1114) [`36de4b8`](https://github.com/ogygiajs/ogygia/commit/36de4b80cc38e037a4ae060ec7c04a86bfee2024) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region capability's `exp` and `ttl` are accepted only as ogygia mints them (plain digits, no leading zero) and refused as `shape` before the signature check otherwise (before, any spelling of the same expiry, such as `+n`, `0n`, `n.0` or `0x…`, verified, so one capability had many URLs).

- [#926](https://github.com/ogygiajs/ogygia/pull/926) [`9caa92e`](https://github.com/ogygiajs/ogygia/commit/9caa92e4d1d3c68058a6e49c99ef6428c0a50db7) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A server island's address is a path from the app's root (`/__ogygia__?…`, under `paths.base` when set), never relative to the page, so it still works in HTML that moves to another page or app under Kit's default `paths.relative`.

- [#1095](https://github.com/ogygiajs/ogygia/pull/1095) [`b3f4d94`](https://github.com/ogygiajs/ogygia/commit/b3f4d9470fc0984fc066a5516068e408b34f4b00) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The region batch endpoint and federation's routes stop reading a request body once it passes their size cap, also when it is sent without a `content-length` (before, such a body was read whole, then refused).

- [#1176](https://github.com/ogygiajs/ogygia/pull/1176) [`25db3c9`](https://github.com/ogygiajs/ogygia/commit/25db3c916335e1fc7d47035bf3a45a1ebbb78db5) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A plugin whose browser `boot` throws no longer stops the runtime's boot: it is reported once (`client_hook_failed`, hook `boot`), the other plugins still boot, and the page's regions still wake.

- [#730](https://github.com/ogygiajs/ogygia/pull/730) [`f7ffd0e`](https://github.com/ogygiajs/ogygia/commit/f7ffd0e83c2f32ce15d8aef69834946dbbca534c) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A build now fails with `secret_in_client_chunk` when a client chunk or asset holds a signing secret (`OGYGIA_SECRET`, or the build's own key) or a server module that signs region addresses.

- [#1368](https://github.com/ogygiajs/ogygia/pull/1368) [`574999e`](https://github.com/ogygiajs/ogygia/commit/574999eff8d5b40bef2b018d9710780269c10f63) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A runtime script the page emits loses every code-origins attribute it carried, however it is written (single quotes, no quotes, spaces around `=`, twice), so the origins the render learned are the ones the browser reads.

- [#986](https://github.com/ogygiajs/ogygia/pull/986) [`d460c55`](https://github.com/ogygiajs/ogygia/commit/d460c5509819e671b11aad23bad91988991f35c5) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/core`: in dev, a region's style module is imported only from the page's code origins, and a dropped download is asked for again only there, the same check an island's own code load uses ([#981](https://github.com/ogygiajs/ogygia/issues/981)).

- [#985](https://github.com/ogygiajs/ogygia/pull/985) [`9459fff`](https://github.com/ogygiajs/ogygia/commit/9459fff9c01bd73ac81a0b30065a581752c5ed79) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A stylesheet an island's code put in the head as it loaded (the bundler adds the CSS the island's chunks need, as on a mounted peer page) leaves with the page after a router navigation, as a fresh load of the next page has none, and comes back with a page whose island runs that code again.

- [#1403](https://github.com/ogygiajs/ogygia/pull/1403) [`891228b`](https://github.com/ogygiajs/ogygia/commit/891228be09a447431064280a2c44c6e3927e17ca) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hydration mismatch report drops a comment where the browser ends it (`--!>`, `<!-->`), and keeps a `<!--` inside a script or a quoted value.

- [#1278](https://github.com/ogygiajs/ogygia/pull/1278) [`925cf79`](https://github.com/ogygiajs/ogygia/commit/925cf79fbbbd3a3b0391b77843c537e2633487c6) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `componentCssHead` no longer links every sheet again when a request asks for the same components a third time.

- [#1541](https://github.com/ogygiajs/ogygia/pull/1541) [`1a475de`](https://github.com/ogygiajs/ogygia/commit/1a475ded9ab584daecf49b180438ce4f4df02d8b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A context that cannot cross into regions is now said, not dropped silently: a one-off `Symbol()` key (`context_key_one_off`) or a function value (`context_value_function`) set with `setContext` from `ogygia` or in a `<Provide>` warns in dev, naming the key and what to use instead; the build warns on a one-off `Symbol()` key it can see (`region_context_key_one_off`), and its "island code reads a context nothing bridges" warning now covers `Symbol.for(name)` keys.

- [#1541](https://github.com/ogygiajs/ogygia/pull/1541) [`1a475de`](https://github.com/ogygiajs/ogygia/commit/1a475ded9ab584daecf49b180438ce4f4df02d8b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A `Symbol.for(name)` context key, set with `setContext` from `ogygia` or in a `<Provide>`'s values, now reaches regions in the browser: it crosses by its name. Before, the drop-in `setContext` left it out and a `<Provide>` holding one failed to render.

- [#474](https://github.com/ogygiajs/ogygia/pull/474) [`e891f09`](https://github.com/ogygiajs/ogygia/commit/e891f09ecd9bd7048ee1ae1b3394ed25a32ae701) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Render deadlines, the region endpoint's rate-limit windows, a lake's `maxAge` and the page-asset budget are now measured on the monotonic clock, so a wall-clock step (an NTP correction, a VM resume) no longer shortens or stretches them.

- [#1887](https://github.com/ogygiajs/ogygia/pull/1887) [`2fdd64b`](https://github.com/ogygiajs/ogygia/commit/2fdd64b9a16e478c5332e0b7dd81574547e37a99) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `Region`'s generated `.svelte.d.ts` no longer names `RegionValue`, `Snippet` and `Component` without importing them, so it type-checks with `skipLibCheck` off; its props are unchanged.

- [#1483](https://github.com/ogygiajs/ogygia/pull/1483) [`25c95f5`](https://github.com/ogygiajs/ogygia/commit/25c95f55f565ac375f07c3ce83fd952af3a81299) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole answer redirected to another origin is refused like a same-origin redirect: no retries, and dev says `region_answer_redirected` with the URL that answered.

- [#852](https://github.com/ogygiajs/ogygia/pull/852) [`a3ca2ad`](https://github.com/ogygiajs/ogygia/commit/a3ca2adb9cd494d9642f633259de8f1d3059e591) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A client navigation to a page with more copies of an island than the current page shows live now gets the extra copies rendered by the server, instead of empty placeholders the browser had to fill.

- [#1618](https://github.com/ogygiajs/ogygia/pull/1618) [`80f4d91`](https://github.com/ogygiajs/ogygia/commit/80f4d91430828e05a08b968d2bb1d762dcafa013) Thanks [@PuruVJ](https://github.com/PuruVJ)! - With `serverDelta` on, a page the router kept (a soft refresh's, a prefetch's) is reused only by a document that still shows the regions its fetch left out: going back to a page after a soft refresh on it no longer brings its regions in empty and fails to hydrate them.

- [#1460](https://github.com/ogygiajs/ogygia/pull/1460) [`3ddf36b`](https://github.com/ogygiajs/ogygia/commit/3ddf36b075f9778c4ca4eed6033cb4d0558ccc1a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In dev, a route group whose name holds a quote mark or an ampersand gets its edited stylesheets live again: the dev-scope meta now escapes the name instead of dropping its quotes.

- [#1966](https://github.com/ogygiajs/ogygia/pull/1966) [`c22268b`](https://github.com/ogygiajs/ogygia/commit/c22268be07d7f0721beb81db35388ea6927f8e6a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A build that ships devtools events on every page (a plugin's `events()` without `lazy`) now marks each page `cache-control: private, no-store`, so a shared cache can't keep one visitor's server events and serve them to another.

- [#882](https://github.com/ogygiajs/ogygia/pull/882) [`724b0f3`](https://github.com/ogygiajs/ogygia/commit/724b0f34bc33489b3c0e1e451fc8ca32cb210f46) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Devtools builds: the devtools stream takes server events only from the response's own side channel, not from one the page's markup carries.

- [#880](https://github.com/ogygiajs/ogygia/pull/880) [`5373f25`](https://github.com/ogygiajs/ogygia/commit/5373f25a356539d016682527e79e106484ad58f4) Thanks [@PuruVJ](https://github.com/PuruVJ)! - On a devtools build, only well-formed server events from the page's devtools side channel enter the event stream, and `ingest()` (a saved trace, another realm) takes only well-formed events of either realm; anything else is left out.

- [#1555](https://github.com/ogygiajs/ogygia/pull/1555) [`65733b6`](https://github.com/ogygiajs/ogygia/commit/65733b67cfe9dfe306720a61f3ccdfbadaa0f9b7) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The check for edits to a sleeping island now watches only the islands still asleep, not the whole document, so DOM changes elsewhere on a large page (a framework hydrating it, web components rendering) no longer run the runtime's code.

- [#594](https://github.com/ogygiajs/ogygia/pull/594) [`0a40057`](https://github.com/ogygiajs/ogygia/commit/0a400570963a8bd5092afb4ad3458dce5878432a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/core`: a click made while an island is starting goes to the island alone; the page's own click listeners hear it once, as the replay when the island is live (late, and with `isTrusted` false), not at the press and then again at the replay.

- [#505](https://github.com/ogygiajs/ogygia/pull/505) [`abc4a42`](https://github.com/ogygiajs/ogygia/commit/abc4a427ca64b94b43f5e6d12d46236bddef5605) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In dev, a file added next to a barrel that already re-exported it is now picked up by the barrels pass and the CSS walk, without restarting the dev server.

- [#1190](https://github.com/ogygiajs/ogygia/pull/1190) [`1bc6577`](https://github.com/ogygiajs/ogygia/commit/1bc6577d9b00374245a06e1f05d4821a1e738b14) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A whole-body swap navigation keeps the objects the next page's seed revived: an island that decodes the same object as `page.data` gets that object, not a fresh copy.

- [#1348](https://github.com/ogygiajs/ogygia/pull/1348) [`e0b4429`](https://github.com/ogygiajs/ogygia/commit/e0b4429e40b98e38872d5bc8eb9cb02de5724f3c) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An `og.$` factory whose code holds `</script` or `<!--` no longer breaks the page in a build: the script that registers the factories keeps it inside its tag.

- [#705](https://github.com/ogygiajs/ogygia/pull/705) [`79e5bfa`](https://github.com/ogygiajs/ogygia/commit/79e5bfa11a1005acda70f73f4f5a742694d602b0) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An `import.meta.og.$` function now travels as its build tag and captures only, never its source: a side whose build lacks the tag refuses it with `fn_revive_missing` instead of rebuilding it from the payload.

- [#2023](https://github.com/ogygiajs/ogygia/pull/2023) [`00a7bc4`](https://github.com/ogygiajs/ogygia/commit/00a7bc44326f65b660ab6cd5c3b06a874d617289) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A peer's live region or kept island, mounted in a shell, is hydrated by the peer's own build, and its next tick or page's props reach it in place (a peer on an older build is hydrated again instead).

- [#1970](https://github.com/ogygiajs/ogygia/pull/1970) [`f9ebb02`](https://github.com/ogygiajs/ogygia/commit/f9ebb024cf1ca688435e9dcc4106931cf43efe9a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island from a mounted peer page now reads the cross-island context its page provides (`<Provide>`, `setContext`, `createContext`), even when the shell provides no context of its own. Before, a production shell left the context bridge out and never handed context to a peer's island, so the island hydrated with its context silently empty. A federated build now also ships the live-region feature a peer's held or kept regions need.

- [#1338](https://github.com/ogygiajs/ogygia/pull/1338) [`0a4a20e`](https://github.com/ogygiajs/ogygia/commit/0a4a20ef14dc1df31f2f4511a09bd970fca893b9) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A form value kept across a navigation goes back into the island it was typed in, found by its component and which copy of it it is, even when the page now has other islands in front of it.

- [#1172](https://github.com/ogygiajs/ogygia/pull/1172) [`c9e4346`](https://github.com/ogygiajs/ogygia/commit/c9e4346be4549773f525e188845ac870f07a3bc0) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A router link whose hash is a bad percent escape (`#%E0`) no longer breaks the navigation after the swap: the router finds the hash target as the browser does (the hash as written first, then decoded, never throwing), so after hooks and `og:page-load` run and the router goes idle.

- [#916](https://github.com/ogygiajs/ogygia/pull/916) [`daa8d5c`](https://github.com/ogygiajs/ogygia/commit/daa8d5c8cee26d1493a451c697e413dd96c82c34) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole's frame address now names the whole call it asks (the endpoint path and every parameter but the capability's own), so two plugin holes alike but for their props, like two deferred peer widgets, no longer share one answer, on one page or across a navigation.

- [#1029](https://github.com/ogygiajs/ogygia/pull/1029) [`40b91ab`](https://github.com/ogygiajs/ogygia/commit/40b91ab2ba808b29b6586972a214ee5869d743bb) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/machine`: A `cache()` set of the value its key already holds keeps it (no `'delete'` notice, so an `onEvict` cleanup no longer runs on a value still held), `set` takes its own `keep`, and a keyed `flights` of one field keys by that field's value with no string built.
  `@ogygia/core`: A region answer written to the frame store costs about a third fewer steps (one cache write, no lookup before it), and an island warm reads its chunk graph once.

- [#1353](https://github.com/ogygiajs/ogygia/pull/1353) [`fc49f63`](https://github.com/ogygiajs/ogygia/commit/fc49f63a7fd3cd3eb048a0c7c4ac851b7dc61c00) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `goto()` returns a rejected promise for a URL it refuses (not http, another origin without `external`, unparsable) instead of throwing, as Kit's `goto` does: `goto(x).catch(...)` now sees it. A `try { goto(x) } catch` without `await` no longer catches it.

- [#1002](https://github.com/ogygiajs/ogygia/pull/1002) [`13e08a2`](https://github.com/ogygiajs/ogygia/commit/13e08a2f643f451e3225ff3595293c4e6b841347) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/core`: an island's graph preload no longer adds a second `<link rel="modulepreload">` for a chunk that another loader (such as Vite's preload helper) linked after the first island started. It now checks the document's links each time it preloads.

- [#1457](https://github.com/ogygiajs/ogygia/pull/1457) [`620d27e`](https://github.com/ogygiajs/ogygia/commit/620d27e2a6c55af9bce1791596c1db70db6321f9) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The head's end is found as the browser reads it: an `app.html` that writes `</HEAD>` gets ogygia's head injections, and a `</head>` inside a head script's text (a JSON-LD string) no longer takes them into the script. The body's end is found in any case.

- [#825](https://github.com/ogygiajs/ogygia/pull/825) [`6f03b81`](https://github.com/ogygiajs/ogygia/commit/6f03b813f8d64004d918a64d03713544f5e4253f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A client navigation to a page at another URL depth no longer adds a second copy of a head tag (the ogygia runtime script, a stylesheet) that the first page wrote with a page-relative URL.

- [#576](https://github.com/ogygiajs/ogygia/pull/576) [`7be0138`](https://github.com/ogygiajs/ogygia/commit/7be01386d3b4a2c8ab50dc651bab9046847b6401) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The head's duplicate-link pass reads each `<link>` attribute as HTML does, so a stylesheet or preload hint whose URL has an apostrophe is no longer dropped, and `data-rel` / `data-href` no longer count as `rel` / `href`.

- [#997](https://github.com/ogygiajs/ogygia/pull/997) [`f018ab4`](https://github.com/ogygiajs/ogygia/commit/f018ab4c52cbbf5f85accacfb8da882d9b734812) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/core`: the server's head checks, link dedupe and runtime placement, and the router's prefetch warm read a page the way the browser does: a tag written inside a comment or inside a script's, title's or textarea's text no longer counts, so the runtime is never moved into a commented-out script or a title, a real stylesheet is never dropped as a copy of a commented one, and text that looks like a region no longer makes the router import a module.

- [#826](https://github.com/ogygiajs/ogygia/pull/826) [`715744f`](https://github.com/ogygiajs/ogygia/commit/715744f75a799f6928cfeaad082c5f84831ebfb1) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A client navigation that keeps a region (a refresh in place, or a link to a page with the same region) now keeps the head tags that region's inner islands wrote, such as the `ogygia-kit-island` stamp and their stylesheets; each such tag names its owning region in a `data-og-owner` attribute.

- [#946](https://github.com/ogygiajs/ogygia/pull/946) [`b54c1bd`](https://github.com/ogygiajs/ogygia/commit/b54c1bdf2963bb01e24ab6c697ff7bc72a786365) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A held region awaited inside another held region's island no longer stays empty when the island re-creates it in the browser: the fresh region paints its value.

- [#1211](https://github.com/ogygiajs/ogygia/pull/1211) [`c52057f`](https://github.com/ogygiajs/ogygia/commit/c52057fb2ff7c6c8c70f994560ab23784cf2751a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A held region rendered in a `load` or by a remote call during the page render no longer mints slot ids the page's own regions also use, and no longer skips more copies on a server-delta navigation than the browser has live.

- [#905](https://github.com/ogygiajs/ogygia/pull/905) [`07c4c5d`](https://github.com/ogygiajs/ogygia/commit/07c4c5dd89ba2a977a9cda1a09c0a3e9949e5be9) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A server island (`render: 'deferred'`) inside a held region that wakes now shows: the region's HTML is rendered the way its component hydrates, so the server island renders inline as it does inside any island, instead of an empty element that was never fetched.

- [#1252](https://github.com/ogygiajs/ogygia/pull/1252) [`527fb37`](https://github.com/ogygiajs/ogygia/commit/527fb376ed209d30ec264a576d9b0e57e8a039f9) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page that awaits a held region with an island inside ships the runtime script again with the router off: the island in the held region's own render no longer takes the page's one runtime claim.

- [#1089](https://github.com/ogygiajs/ogygia/pull/1089) [`c4a1b4a`](https://github.com/ogygiajs/ogygia/commit/c4a1b4af012b9de49fbf2e6c3c48518c462160ca) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A router navigation from a styled held region to an unstyled one in the same place no longer keeps the first region's `<link data-ogygia-region-css>` inside the second: a region's sheet counts as render output in the morph.

- [#440](https://github.com/ogygiajs/ogygia/pull/440) [`4a038b4`](https://github.com/ogygiajs/ogygia/commit/4a038b448068093e5333c21f31db4511c9cda23f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A cached hole (`maxAge`) that reads a flag, or a cookie, header or `locals` value, for an anonymous visitor is no longer kept and served to other visitors.

- [#830](https://github.com/ogygiajs/ogygia/pull/830) [`d5a120a`](https://github.com/ogygiajs/ogygia/commit/d5a120aec9634a976628e564a26b11ce98fc3969) Thanks [@PuruVJ](https://github.com/PuruVJ)! - On a Kit-hydrated page, a deferred region whose props hold a shared object (a wired class instance, a store) now has the same identity in the browser as on the server, so a region Kit mounts afresh finds its server-minted address and loads.

- [#952](https://github.com/ogygiajs/ogygia/pull/952) [`7e9f615`](https://github.com/ogygiajs/ogygia/commit/7e9f61576b0a5595f61dc4bf104ff9be9159b773) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A server island inside a server island that sits in an island no longer waits for that island to wake: it fetches and shows on its own schedule, even when the island waits for a press.

- [#1767](https://github.com/ogygiajs/ogygia/pull/1767) [`f7e0684`](https://github.com/ogygiajs/ogygia/commit/f7e06841d30572eb620d3b302e310b29a674f5ff) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/core`: a deferred region refused with `sig`, `shape` or `foreign-key` (a server of another build or key, as in a rolling deploy from 0.12.x) asks once more after half a second, so a load balancer can route it to a server of the page's own build; if that is refused too, `region_answer_denied` says so and the fallback stands.

- [#1032](https://github.com/ogygiajs/ogygia/pull/1032) [`4c732c6`](https://github.com/ogygiajs/ogygia/commit/4c732c62b9f52ee0eee62b66021fa00df3b0918c) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole with `maxAge` whose render reads `page.data` or calls a remote query is kept in the server's render cache again: the page it renders for is part of its key, not a read about the visitor.

- [#680](https://github.com/ogygiajs/ogygia/pull/680) [`f8a4fbf`](https://github.com/ogygiajs/ogygia/commit/f8a4fbfa5ab3d3cd0f250d579a99ca930da50c26) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole that a region refresh gives new props while its first fetch is still out now fetches and shows the new answer, instead of keeping the old props' answer.

- [#967](https://github.com/ogygiajs/ogygia/pull/967) [`8ef4954`](https://github.com/ogygiajs/ogygia/commit/8ef4954c07d02de7fd42d9e1134745d8b9c97f6c) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A deferred region the endpoint rate-limited no longer gives up for good: the endpoint's 429 now carries `Retry-After` (the time left in the visitor's window), and the region asks again after it (at most a minute) instead of spending its tries inside the window.

- [#1210](https://github.com/ogygiajs/ogygia/pull/1210) [`a365b26`](https://github.com/ogygiajs/ogygia/commit/a365b26445fa66c337123611559a37f7a52edb8f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole whose server render throws is now said in production too (`region_render_failed`, with the error, in the server's log). It was said only in dev, so a hole that failed only in production answered 500 with nothing logged. The visitor's answer is unchanged: an opaque 500.

- [#897](https://github.com/ogygiajs/ogygia/pull/897) [`226364d`](https://github.com/ogygiajs/ogygia/commit/226364ded4e39dd77341df523240f04c3b1a78e7) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A deferred region whose fetch fails while the browser is offline, or an island whose code fails to download then, now tries again once the browser is back online instead of giving up for the life of the page; a region that finally gives up says `region_fetch_failed` in production too.

- [#446](https://github.com/ogygiajs/ogygia/pull/446) [`37a9eaf`](https://github.com/ogygiajs/ogygia/commit/37a9eaf39877c88681dbd651eeac30d4719b1c8b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole whose `prefetch` warm still waits for a background turn fetches at once when it wakes on screen, the visitor reaches for it, or `preload()` asks for it, instead of waiting behind the page's other prefetches.

- [#855](https://github.com/ogygiajs/ogygia/pull/855) [`db021f1`](https://github.com/ogygiajs/ogygia/commit/db021f1c51948228b2f0f22f7ba2d999a04a9ee3) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/core`: island code loads only from the page's origin, the runtime's own, and the origins the server names on the runtime's script (a federation peer's); an `entry` or `src` anywhere else is refused with `island_code_refused`, and a region's `src` re-points only its own island's built file ([#851](https://github.com/ogygiajs/ogygia/issues/851)).

- [#1203](https://github.com/ogygiajs/ogygia/pull/1203) [`2378a3c`](https://github.com/ogygiajs/ogygia/commit/2378a3cf092ae7f9d30db416b060841e83e47386) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A production server that cannot find or read the client build's handoff (`og-region-deps.json`) now says so (`island_deps_handoff_missing`, with the paths it tried) instead of rendering every hole without its CSS and preloads in silence. A handoff that failed to read or parse is tried again on the next request instead of being replaced by an empty one for the life of the process.

- [#838](https://github.com/ogygiajs/ogygia/pull/838) [`b823bff`](https://github.com/ogygiajs/ogygia/commit/b823bff47a5b5cecb6e595893f42897754141e55) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/core`: the island graph keeps every entry whatever its name; one named `__proto__` was lost on the way to the page ([#994](https://github.com/ogygiajs/ogygia/issues/994)).

- [#1119](https://github.com/ogygiajs/ogygia/pull/1119) [`4c64ac7`](https://github.com/ogygiajs/ogygia/commit/4c64ac72de7259124e59339ef7fd6a8644f7e83c) Thanks [@PuruVJ](https://github.com/PuruVJ)! - On a csr=false page, an island's `<svelte:head>` content stands in `<head>` where the server wrote it, whatever order the islands wake in, so two islands' head styles that set one property no longer swap winners from one load to the next.

- [#1125](https://github.com/ogygiajs/ogygia/pull/1125) [`17834e0`](https://github.com/ogygiajs/ogygia/commit/17834e01bf2359c57b3ffbead88b5af2793e8f23) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A `<style>` written over several lines in an island's `<svelte:head>` is one copy once the island wakes: the page's server copy is retired, as it is for single-line head content.

- [#1924](https://github.com/ogygiajs/ogygia/pull/1924) [`7929876`](https://github.com/ogygiajs/ogygia/commit/7929876b0ec1432546a1f2329f01e318984b7702) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island whose code failed to load during a short outage wakes once the connection is back. It used to look up the build map first, and if the connection came back during that lookup, the island ended as failed until the page reloaded.

- [#1309](https://github.com/ogygiajs/ogygia/pull/1309) [`3fde46a`](https://github.com/ogygiajs/ogygia/commit/3fde46adb46565ca8ec837d9eb33f1f54c41e1a5) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The islands endpoint is decided once per server, by the first `handle()` (or the first render when none named one), and never moves: a later `handle()` naming another one, from a second copy of ogygia too, is `islands_endpoint_conflict` (thrown in dev, said in production) and the first path stays, so the pages already minted and the handle that answers them never name two paths and holes no longer come back empty.

- [#1197](https://github.com/ogygiajs/ogygia/pull/1197) [`115137c`](https://github.com/ogygiajs/ogygia/commit/115137cc1a7ae4170c0ccce199bbe71a074936a3) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The islands endpoint answers on its one path under the app's base, the path every capability is minted for: with `handle({ endpoint: '/api' })`, a page at `/docs/api` is a page again, not taken for a hole render. A second `handle()` naming another endpoint in one production server is now said (`islands_endpoint_conflict`) instead of silently replacing the first.

- [#1086](https://github.com/ogygiajs/ogygia/pull/1086) [`9f87204`](https://github.com/ogygiajs/ogygia/commit/9f87204d45b7dab9be314237d73807fe8de54c9c) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A head link the router keeps across a client navigation to a deeper or shallower path still names its file: the router reads each page-relative head URL (Kit's default `../_app/...`) against the address its page wrote it for and leaves loaded links as they are; only a parked (disabled) sheet, not fetched yet, is made root-relative before the address moves.

- [#1088](https://github.com/ogygiajs/ogygia/pull/1088) [`59495f6`](https://github.com/ogygiajs/ogygia/commit/59495f620fbab94c17a1278eb3a3c70d0c41929e) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region kept across a client navigation (`keep: 'name'`) now carries the next page's `data-og-fp` along with its props, so its props sidecar is found and the router lists the islands the page really holds.

- [#841](https://github.com/ogygiajs/ogygia/pull/841) [`99e9496`](https://github.com/ogygiajs/ogygia/commit/99e94962c3f7bb94a6bdd1b3e009b479eae1991c) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island waiting for SvelteKit on a csr=true page no longer waits forever when Kit's own client files fail to download: it fails, and the page says `kit_boot_failed` once.

- [#2015](https://github.com/ogygiajs/ogygia/pull/2015) [`19f3a73`](https://github.com/ogygiajs/ogygia/commit/19f3a730aa14ffd7ff6fe25febf9e4895fb8d08f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island waiting for Kit's page on a Kit document now ends its wait with `kit_boot_failed` when one of the page's own Kit files (a route node) fails to load, not only Kit's entry files: it no longer waits forever.

- [#841](https://github.com/ogygiajs/ogygia/pull/841) [`99e9496`](https://github.com/ogygiajs/ogygia/commit/99e94962c3f7bb94a6bdd1b3e009b479eae1991c) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island waiting for SvelteKit no longer imports a file named by a boot-shaped inline script that came in as markup: only files on the page's or the runtime's origin are imported.

- [#1748](https://github.com/ogygiajs/ogygia/pull/1748) [`74a5864`](https://github.com/ogygiajs/ogygia/commit/74a5864e2cd4daf321458fc2326f06062c982d81) Thanks [@PuruVJ](https://github.com/PuruVJ)! - On an app with no router, a page that shows a mounted peer page's islands (a `mount.kit` catchall) loads the runtime, so those islands wake: no runtime was shipped when the page rendered no region of its own.

- [#1747](https://github.com/ogygiajs/ogygia/pull/1747) [`bf5db5d`](https://github.com/ogygiajs/ogygia/commit/bf5db5dd5c19f7d84ff9bc032c693cd82dfc54f8) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A Kit page's runtime script names the code origins its render learned (a mounted peer page whose runtime is served from another origin): they were dropped, because Kit runs the page transform outside its request store.

- [#1856](https://github.com/ogygiajs/ogygia/pull/1856) [`a878cae`](https://github.com/ogygiajs/ogygia/commit/a878cae9c9263fc38f342371ee150dcae95240ab) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In dev, a csr=true page whose SvelteKit start script ogygia cannot hold until its runtime booted now warns (`kit_start_ungated`) instead of letting Kit start first without a word.

- [#1711](https://github.com/ogygiajs/ogygia/pull/1711) [`a44b2c4`](https://github.com/ogygiajs/ogygia/commit/a44b2c4a60f1391aa01e5f872a26b44ddcf4fb14) Thanks [@PuruVJ](https://github.com/PuruVJ)! - On a csr=true page with regions, Kit now starts only after ogygia's runtime is ready, so lakes keep their content when Kit remounts the page; before, a fast Kit start could leave every lake empty. Kit still starts if the runtime fails to load, and a hash-based CSP gets the hash of Kit's changed start script.

- [#892](https://github.com/ogygiajs/ogygia/pull/892) [`4d7af4c`](https://github.com/ogygiajs/ogygia/commit/4d7af4c879493fc81c6491c8e71fdc35159195bf) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The server takes an SPA nav's live-copy header over the size the router ever sends as no claim, and renders every region.

- [#1566](https://github.com/ogygiajs/ogygia/pull/1566) [`c7c1514`](https://github.com/ogygiajs/ogygia/commit/c7c1514154c90fbcf8d7abc7d08aa283c4798ccf) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Two lakes of the same component with different props each keep their own content when Kit remounts a csr=true page; before, the second showed the first one's HTML and lost its own islands.

- [#1229](https://github.com/ogygiajs/ogygia/pull/1229) [`e2ea18d`](https://github.com/ogygiajs/ogygia/commit/e2ea18de7542130788504b1c7ccc370145ca7dec) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In dev, an island whose hydrate renders a different number of lakes than its server HTML had says so (`rule_lake_restored`) instead of dropping a lake's content silently.

- [#1443](https://github.com/ogygiajs/ogygia/pull/1443) [`94f89d5`](https://github.com/ogygiajs/ogygia/commit/94f89d5836ded01af03afbd5b294f682010e5161) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A lake whose host island puts its content back is settled at once when a region inside it waited: a later refresh of that lake no longer re-enters its regions as if they still waited.

- [#1692](https://github.com/ogygiajs/ogygia/pull/1692) [`a8c1cb4`](https://github.com/ogygiajs/ogygia/commit/a8c1cb492ab1ec401dd74c9f30927a19667309d5) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island's hydrate no longer moves its lakes out and back: a custom element in a lake stays connected through the hydrate, and what its own runtime did to its light DOM is no longer taken for drift.

- [#1364](https://github.com/ogygiajs/ogygia/pull/1364) [`33dc452`](https://github.com/ogygiajs/ogygia/commit/33dc4528c2f6d188fe4ccd0fbbef7d2b8bb9b06c) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A streamed page's late chunk swaps into its slot when one of its sheet hrefs or its slot id holds a quote or a backslash; before, it stayed out, or its sheet was added twice.

- [#1889](https://github.com/ogygiajs/ogygia/pull/1889) [`81e1725`](https://github.com/ogygiajs/ogygia/commit/81e1725dfda91278f685ec45d81c5c928fd52749) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island a client navigation loads late no longer reports `island_load_failed` when its load fails after the island was already taken off the page.

- [#594](https://github.com/ogygiajs/ogygia/pull/594) [`0a40057`](https://github.com/ogygiajs/ogygia/commit/0a400570963a8bd5092afb4ad3458dce5878432a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A lazy chunk whose download failed is asked for again in Safari too, and in Firefox a chunk whose dependency failed is no longer retried as that dependency (which ran a second copy of it and broke the wake): the build hands each lazy loader its own file.

- [#595](https://github.com/ogygiajs/ogygia/pull/595) [`98730f8`](https://github.com/ogygiajs/ogygia/commit/98730f80ddfef822c16ab7a21800326b9656ad5f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A lazy chunk's failed retry fails its caller at once, and a use that comes before the runtime knows why it failed waits for that answer instead of failing with it (in Safari, a click right after a failed prefetch now navigates in place).

- [#2039](https://github.com/ogygiajs/ogygia/pull/2039) [`e55454d`](https://github.com/ogygiajs/ogygia/commit/e55454dccd1c15f5e707ac9227ed43a7fbc7842f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A remote query refreshed by an island's own handler after the island left the page (a click awaiting a command, then a navigation) is a no-op instead of Kit's "No cached query found" error; the next page still reads that query fresh.

- [#782](https://github.com/ogygiajs/ogygia/pull/782) [`bab2aff`](https://github.com/ogygiajs/ogygia/commit/bab2aff60f5e3d10c4f1136f2ad8bfafd2e68efb) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A static live region put back on the page after a minute away keeps the newest answer it showed, instead of repainting its last tick over it.

- [#823](https://github.com/ogygiajs/ogygia/pull/823) [`6bd663c`](https://github.com/ogygiajs/ogygia/commit/6bd663cffbf1f2fb94488b124e8b843a64168025) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A live query in an island now keeps updating after a client navigation that keeps the island; the navigation releases only the query instances that departed islands held.

- [#857](https://github.com/ogygiajs/ogygia/pull/857) [`c19ba92`](https://github.com/ogygiajs/ogygia/commit/c19ba9257bed55632bbe18fb1aeb90e1c8eed689) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A live query that a kept island reads only from a component it mounts later keeps running after a client navigation in which another island that read it leaves.

- [#943](https://github.com/ogygiajs/ogygia/pull/943) [`08e5c16`](https://github.com/ogygiajs/ogygia/commit/08e5c167a58680dc7ce05620db033ed0fab9d9cf) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A live region whose island file cannot load stops trying on every tick: it says `island_load_failed` once, shows each later tick's server HTML, and no longer throws the import's error at the page or asks the server about the file again.

- [#683](https://github.com/ogygiajs/ogygia/pull/683) [`0e4f3a8`](https://github.com/ogygiajs/ogygia/commit/0e4f3a80d7736b5f018e74071760f2a8f2bd2444) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A static live region no longer paints a tick over a newer update of the same region (a command that returned it) that landed while the tick was on its way, nor a tick whose data version is older than the one on screen.

- [#491](https://github.com/ogygiajs/ogygia/pull/491) [`1e96c8c`](https://github.com/ogygiajs/ogygia/commit/1e96c8c4cd02421a050bb6fab33ff5265425f438) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Two builds of the same code write the same `og-locations` map under the same name, so a deploy with no island change no longer busts its cache.

- [#878](https://github.com/ogygiajs/ogygia/pull/878) [`08fd293`](https://github.com/ogygiajs/ogygia/commit/08fd2937c323bdbbaac6ca0f3dac694dfff9d786) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole answer's region URLs, island graph and region CSS are read as a browser reads the tags: a region or sheet inside an HTML comment is left alone, and upper-case tags, single-quoted values and a quoted `>` no longer hide one.

- [#1116](https://github.com/ogygiajs/ogygia/pull/1116) [`9f7eac5`](https://github.com/ogygiajs/ogygia/commit/9f7eac5020cbe1c74fc030a302ff8b1c8f17fcb6) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/core`: Reading tags out of server HTML (the head dedupe, region CSS, hole answers, seed injection, stitching) costs 2 to 53% fewer steps: each tag is read once, a character at a time.
  `@ogygia/federation`: Lifting a peer page and pinning its asset refs costs about half the steps: one walk, each tag's attributes read once.

- [#999](https://github.com/ogygiajs/ogygia/pull/999) [`97d59ed`](https://github.com/ogygiajs/ogygia/commit/97d59ed62c67947d2bac5544f708461157acafd2) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/core`: holes that read `page.data` show the data of the page a router navigation leads to, not of the page it left. The navigation's hole batch now names its destination as its referrer.

- [#999](https://github.com/ogygiajs/ogygia/pull/999) [`97d59ed`](https://github.com/ogygiajs/ogygia/commit/97d59ed62c67947d2bac5544f708461157acafd2) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/core`: a router navigation groups the next page's deferred holes by endpoint, as the first load does. A peer widget's hole no longer sends the whole batch to its own path, which answered 403, and no region call is sent to an endpoint that does not know it.

- [#1048](https://github.com/ogygiajs/ogygia/pull/1048) [`f848e22`](https://github.com/ogygiajs/ogygia/commit/f848e227447c653eba6878a8a9712c6fff8e087e) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page reached by a client navigation loads island code from the code origins its own response names (a federation peer's CDN), instead of refusing them until a full reload.

- [#1963](https://github.com/ogygiajs/ogygia/pull/1963) [`2bd2d0a`](https://github.com/ogygiajs/ogygia/commit/2bd2d0a6fc88a0b93f5a6b2ca1f01e6d32ade27f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The devtools now say `opt-out` when a navigation swaps the whole page because the page opted out of the in-place update with `data-og-no-reconcile`. It used to say `shadow-region`.

- [#797](https://github.com/ogygiajs/ogygia/pull/797) [`69c3a26`](https://github.com/ogygiajs/ogygia/commit/69c3a2683d22dcb7a045329f4c5ac850b74fff7b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - After a client navigation, the next page's head nodes (its `<style>` and stylesheet `<link>` among them) sit in the order a fresh load has them, after the app's global styles, so the cascade is the same however the page was reached.

- [#785](https://github.com/ogygiajs/ogygia/pull/785) [`1e21a17`](https://github.com/ogygiajs/ogygia/commit/1e21a177fa1d5da48c7bccaa15107b0676c60ce1) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A client navigation to a page with no `<title>` no longer leaves an empty `<title>` in the head; the page matches a fresh load of it.

- [#1453](https://github.com/ogygiajs/ogygia/pull/1453) [`16b6c56`](https://github.com/ogygiajs/ogygia/commit/16b6c56d26563e1db9534e7c3c92acda2bba5f29) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island nested beside an `{@html}` that a third-party script edits before the islands wake is put back from the server markup at the wake, instead of the outer island throwing its hydration away.

- [#1522](https://github.com/ogygiajs/ogygia/pull/1522) [`9299656`](https://github.com/ogygiajs/ogygia/commit/9299656c4bcba0e726f1652fe7eb9924315139ea) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Dev no longer warns that a nested island's schedule is ignored when it is the same schedule as the island around it (a `wake: 'load'` island inside a `wake: 'load'` island, such as one rendered in a mobile menu sheet).

- [#1214](https://github.com/ogygiajs/ogygia/pull/1214) [`ecd3b32`](https://github.com/ogygiajs/ogygia/commit/ecd3b32211fb336e5278113ce7cc2d8c0b08d30f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `data-og-no-reconcile` on `<body>` itself now opts the page out of the router's in-place reconcile, as it does on any element inside the body.

- [#485](https://github.com/ogygiajs/ogygia/pull/485) [`ee4cebc`](https://github.com/ogygiajs/ogygia/commit/ee4cebcfdaa72cedfb35a68333bb7a0bd646cb7c) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `import.meta.og.bake` addresses each evaluated bundle by a 64-bit hash of its inputs (was 32-bit), so two modules can no longer share a cached bake by collision.

- [#719](https://github.com/ogygiajs/ogygia/pull/719) [`f878494`](https://github.com/ogygiajs/ogygia/commit/f878494325a282256a45cfe4208585d7350866bc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `ogygia.files` checks that each declared path stays inside its package by the path the file really has, so a symlink in the package that leads out of it is refused (`package_files_escapes`) or left out of a glob.

- [#577](https://github.com/ogygiajs/ogygia/pull/577) [`13aa062`](https://github.com/ogygiajs/ogygia/commit/13aa062ec40f5d76e37671e30230dc5f0cb0ab61) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A `$page.data` promise nested more than 65 levels deep, or inside a cyclic value, now streams into regions like any other: before, it was left in the seed, the page failed to serialize it, and a rejection went unhandled.

- [#577](https://github.com/ogygiajs/ogygia/pull/577) [`13aa062`](https://github.com/ogygiajs/ogygia/commit/13aa062ec40f5d76e37671e30230dc5f0cb0ab61) Thanks [@PuruVJ](https://github.com/PuruVJ)! - On a router (non-navigate) request, `$page.data` with promises keeps its key order in the seed; before, keys came in the order their values settled.

- [#1436](https://github.com/ogygiajs/ogygia/pull/1436) [`8501aa3`](https://github.com/ogygiajs/ogygia/commit/8501aa3a287a9a3e6bdc03c49d5d37fe159a595f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A streamed `page.data` promise read again after its value arrived (two regions sharing it, a lazily woken island) is the same settled promise, no longer rejected as `page_promise_unresolved`.

- [#1627](https://github.com/ogygiajs/ogygia/pull/1627) [`b43988f`](https://github.com/ogygiajs/ogygia/commit/b43988f3006a8a9fa4df719b944647151c4b8a23) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole or remote call rendering for a page whose data answer breaks before its first line now renders without the page's facts, as for any other failed look-up, instead of failing.

- [#1000](https://github.com/ogygiajs/ogygia/pull/1000) [`a29b558`](https://github.com/ogygiajs/ogygia/commit/a29b55839110d45b3e61b8c706d07d803ef68b82) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/core`: a hole or remote-rendered region that reads `page.data` always renders with the facts its page look-up returned. Before, it could silently render with an empty `page.data` when the look-up's answer was not kept.

- [#1768](https://github.com/ogygiajs/ogygia/pull/1768) [`45632dd`](https://github.com/ogygiajs/ogygia/commit/45632ddc08197386d8c4bfa0bc22b47a395930e7) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/core`: the `page.data` keys a deferred region's answer brings are no longer lost when an island that woke before the answer hydrates first: they wait for devalue to load, then join the page, so islands inside the region read them.

- [#1190](https://github.com/ogygiajs/ogygia/pull/1190) [`1bc6577`](https://github.com/ogygiajs/ogygia/commit/1bc6577d9b00374245a06e1f05d4821a1e738b14) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region that reunites with an object another region decoded now owns it too, so a navigation that removes the first region no longer releases the object the kept one still shows.

- [#1190](https://github.com/ogygiajs/ogygia/pull/1190) [`1bc6577`](https://github.com/ogygiajs/ogygia/commit/1bc6577d9b00374245a06e1f05d4821a1e738b14) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A client navigation releases the page objects nothing on the next page holds (a seed's values, a decode outside any region), so the hub no longer grows with every page visited in the tab.

- [#1302](https://github.com/ogygiajs/ogygia/pull/1302) [`0845054`](https://github.com/ogygiajs/ogygia/commit/0845054c12ddb4e4e355f121dd29515da97386aa) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Dev now says `page_payload_unreadable`, with the error, when the browser cannot read back data the server wrote for islands (the page seed, page facts, the holes record, the context marker, remote functions' data). Islands used to go on without it and nothing was said; the usual cause is a custom type the server's `transport` encodes with no decoder in the browser.

- [#1327](https://github.com/ogygiajs/ogygia/pull/1327) [`239e0e7`](https://github.com/ogygiajs/ogygia/commit/239e0e703f7cdf523a87ce5e3da8a4a523ab3071) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A streamed load promise that never settles no longer holds the server's response open after the visitor leaves: the wait ends with the request and the response closes. A region rendered outside its page now gets a rejected promise (`page_promise_unresolved`) instead of one that stays pending when Kit's data answer ends without its value. Dev warns (`page_promise_pending`) when a streamed promise is still pending after 10 s.

- [#1318](https://github.com/ogygiajs/ogygia/pull/1318) [`295b9a8`](https://github.com/ogygiajs/ogygia/commit/295b9a8fa3ad4df756478e87d471fef3adb5ba98) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A streamed `page.data` promise in an island no longer waits forever when its value can no longer come: once the page has loaded with no value for it, or its value came but the code to read it never downloaded, it is rejected with `page_promise_unresolved` and `{#await}` shows its catch branch.

- [#1133](https://github.com/ogygiajs/ogygia/pull/1133) [`8686f2e`](https://github.com/ogygiajs/ogygia/commit/8686f2e355ecdd04a003fe1ce8a80f9e6580a7c5) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region that leaves the page while its answer waits on its stylesheet no longer stays "painting" for good: its paint ends with the region. In dev and in `OGYGIA_RULES=1` builds, a new rule `rule_region_left_busy` reports a region that left the page with one of its machines still mid-work.

- [#838](https://github.com/ogygiajs/ogygia/pull/838) [`b823bff`](https://github.com/ogygiajs/ogygia/commit/b823bff47a5b5cecb6e595893f42897754141e55) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/core`: the batch stream reader skips any number of malformed parcel openings in a loop, instead of running out of stack.

- [#912](https://github.com/ogygiajs/ogygia/pull/912) [`4cfe3ea`](https://github.com/ogygiajs/ogygia/commit/4cfe3eac3d6d244d9b0bae302a571a4331c0da5f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A federated app's production runtime now ships what a peer's regions need (the frame store, morph, lakes, wakes), so a peer's `render: 'deferred'` widget loads in an app with no deferred region of its own.

- [#958](https://github.com/ogygiajs/ogygia/pull/958) [`9e1480b`](https://github.com/ogygiajs/ogygia/commit/9e1480b2b4a71d85b9897ab3dc1b84dcaee576cc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A peer's island (fragment federation) whose code download fails once is asked for again under a fresh URL, like the app's own islands, instead of never loading. A retry goes only to the origin the island's file was first asked from.

- [#1012](https://github.com/ogygiajs/ogygia/pull/1012) [`26f7e95`](https://github.com/ogygiajs/ogygia/commit/26f7e95bbdc78ff99ab119e2bdee5173b3f0d6f3) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A deferred peer region (and any plugin capability) names the key that signed it, as a region hole does: a server of another deployment (a rolling deploy without one shared OGYGIA_SECRET) refuses it as `foreign-key`, with the advice that goes with it, instead of as a bad signature.

- [#1819](https://github.com/ogygiajs/ogygia/pull/1819) [`dcecc57`](https://github.com/ogygiajs/ogygia/commit/dcecc5774d36a8b9ac1e75d35dde175d163423b6) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A plugin's `handle`, and a `transformPageChunk` passed to `resolve()` or a plugin's `next()`, are called on their own object, so one written as a method can use `this`.

- [#1470](https://github.com/ogygiajs/ogygia/pull/1470) [`a13ad32`](https://github.com/ogygiajs/ogygia/commit/a13ad3298d9713931d4e3834f179271095129b89) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A plugin's signed hole (federation's `/og/frag`) now pays the visitor's region rate budgets as a region hole does: the probe budget before the signature check, the render budget after. A federation hole can now answer 429 with Retry-After under load.

- [#1359](https://github.com/ogygiajs/ogygia/pull/1359) [`5ff44f8`](https://github.com/ogygiajs/ogygia/commit/5ff44f831df630b75c2a6151fa09afea4c164a84) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In dev, a plugin's signed hole (a deferred federation widget) no longer answers 429 after the server hooks module runs a second time.

- [#802](https://github.com/ogygiajs/ogygia/pull/802) [`19fa62d`](https://github.com/ogygiajs/ogygia/commit/19fa62df5a66032a717a9230816293c52b070dc7) Thanks [@PuruVJ](https://github.com/PuruVJ)! - core: a plugin's `app.sign`, `app.verify` and `app.capability` sign in the plugin's own domain (its name, length-prefixed), so nothing a plugin signs checks as a region link or as another plugin's, dotted names included; plugin capability links minted before the upgrade are refused once and fall back like any refused hole

- [#747](https://github.com/ogygiajs/ogygia/pull/747) [`771fa53`](https://github.com/ogygiajs/ogygia/commit/771fa533c242b5b7a55f2e982e5737e5f11508f7) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/postrender`: **Breaking:** a page rendered for a request that carries a cookie or an `authorization` header is not stored (it is still served a stored copy, and its own render is stamped `private, no-store`); a route whose pages are the same with them opts in with `config = { postrender: 'with-credentials' }`. `@ogygia/core`: a render's per-visitor reads also count a function in `locals`, `in` and the keys of `locals`, the request headers read whole or copied while one is personal, `headers.has()` and a request `clone()`, client address, forwarded host, location and session headers, `getClientAddress()`, per-request `platform` data, and an own-origin `fetch` that carries the visitor's cookies.

- [#443](https://github.com/ogygiajs/ogygia/pull/443) [`8b120e2`](https://github.com/ogygiajs/ogygia/commit/8b120e2a62fd4529e3959a2ff940ae1bddc807ae) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island's code that a page prefetch started downloading at low priority is raised when the island wakes on screen or the visitor reaches for it, and a hover no longer waits behind the prefetch it repeats.

- [#712](https://github.com/ogygiajs/ogygia/pull/712) [`5320d28`](https://github.com/ogygiajs/ogygia/commit/5320d28d356ff4232ebebbb09e179d40803d67f8) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `preload(region)` sends no request when the region's address is another origin; every fetch of a hole now checks its endpoint is this origin before it goes out.

- [#760](https://github.com/ogygiajs/ogygia/pull/760) [`90a7449`](https://github.com/ogygiajs/ogygia/commit/90a744948a95004c40088f00f3774406293f320b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - devtools: in production the profiler accepts only a secret of at least 16 bytes; a shorter one keeps its pages closed and says so (`devtools_profiler_secret_short`)
  devtools: the profiler allows ten wrong keys per address in 15 minutes (the login form, `x-profiler-key` and `x-profile` share the count), then answers 429 until the window passes
  devtools: a profiler login is a random session id the server signs; it expires after 12 hours, logout ends it, and any change to it is refused (everyone logs in once again after the upgrade)
  devtools: the profiler's beacon flag cookie belongs to one login: it ends when that session expires or logs out

- [#1964](https://github.com/ogygiajs/ogygia/pull/1964) [`733aa1c`](https://github.com/ogygiajs/ogygia/commit/733aa1ce9b167fd65386fbef8ad8ef12e7c2274d) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The profiler now names seed references as the reason an island's props went to devalue when the props themselves were plain JSON. It used to show no reason at all.

- [#1507](https://github.com/ogygiajs/ogygia/pull/1507) [`9762036`](https://github.com/ogygiajs/ogygia/commit/976203688e13378b36a351894cb3d2e595c3f80c) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole whose island module throws as it loads, or whose props do not decode, is said in the server's log in production too (`endpoint_props_decode_failed`), not only in dev. The visitor's 403 stays opaque.

- [#594](https://github.com/ogygiajs/ogygia/pull/594) [`0a40057`](https://github.com/ogygiajs/ogygia/commit/0a400570963a8bd5092afb4ad3458dce5878432a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A click on an island that goes live while its wake is still ending acts once: the click queued for the replay no longer also reaches the island's handlers.

- [#1301](https://github.com/ogygiajs/ogygia/pull/1301) [`cb0633e`](https://github.com/ogygiajs/ogygia/commit/cb0633eec6e9bc0dc371a67bb4d064334070b867) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Past the region endpoint's rate-limit cap, an address whose window already ended is let go first: a visitor who spent their budget in a window still open no longer gets a fresh one early.

- [#1269](https://github.com/ogygiajs/ogygia/pull/1269) [`94f10fe`](https://github.com/ogygiajs/ogygia/commit/94f10fe870e303386caf0e39d6ea678c240b384c) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A visitor whose rate-limit window rolled over counts as recently seen, so under pressure it is no longer the first address let go (and handed a fresh budget).

- [#980](https://github.com/ogygiajs/ogygia/pull/980) [`6856e83`](https://github.com/ogygiajs/ogygia/commit/6856e83d1013eac408ea856e95c870302c96208f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - When the region render budget runs out for a private, loopback or link-local client address (a proxy's, shared by every visitor behind it), the server warns once with `rate_limit_shared_address`.

- [#529](https://github.com/ogygiajs/ogygia/pull/529) [`32177c7`](https://github.com/ogygiajs/ogygia/commit/32177c785eef04983c7a5687c1944829fa2e0f1e) Thanks [@PuruVJ](https://github.com/PuruVJ)! - - `@ogygia/core`: four new runtime hooks for a plugin's browser half: `regionWoke`, `regionMismatched`, `navStarted` and `loadStarted`; `navigated` now says whether the regions were `reconciled`, and `holeFailed` carries the hole's `el`.
  - `@ogygia/devtools`: the dock's Page, Hydration and Session readers and the testing API read the runtime hooks instead of core's event layer.
  - `@ogygia/insights`: a recorded session holds the runtime hook calls (`SessionData.hooks`, `HookEntry`) instead of core's events.

- [#829](https://github.com/ogygiajs/ogygia/pull/829) [`0767267`](https://github.com/ogygiajs/ogygia/commit/07672676193b4c8e20f789aa0c94af455ecb231c) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The read set (`facts.reads`) is a plain shape, so core's built types and a plugin's agree on it.

- [#709](https://github.com/ogygiajs/ogygia/pull/709) [`62e47da`](https://github.com/ogygiajs/ogygia/commit/62e47da0ed16d662934c754fcacac82a98860e98) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A batch of holes is sent only to this origin's endpoint and writes nothing from an answer that ended on another origin, and `invalidateAll()` merges a refreshed page only when its fetch landed on this origin. Every string the runtime turns into DOM now goes through one module.

- [#714](https://github.com/ogygiajs/ogygia/pull/714) [`9c93fb1`](https://github.com/ogygiajs/ogygia/commit/9c93fb1655db4d07cf9fbf43f55ef3ce080f6782) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Every region response now says how it may be cached: a `keepFallback()` answer (204) carries its hole's own policy (`no-store`, or `private, max-age` when the hole opted in), and refusals and errors (403, 405, 400, 413, 429, 500) are `no-store`.

- [#778](https://github.com/ogygiajs/ogygia/pull/778) [`9b9f253`](https://github.com/ogygiajs/ogygia/commit/9b9f253baf604bc8783414ed86d79e086a095878) Thanks [@PuruVJ](https://github.com/PuruVJ)! - core: region links are signed through `capability()`, naming the islands endpoint they are for and refusing a lifetime longer than the app ever mints; links stay identical between renders, and links signed before (pages cached before the upgrade) still work and are re-signed in the new form when renewed
  machine: `capability().mintUntil()` mints a token that expires at a given time, so tokens without a nonce stay identical across a window the caller picks

- [#1371](https://github.com/ogygiajs/ogygia/pull/1371) [`1073b6a`](https://github.com/ogygiajs/ogygia/commit/1073b6a86d47169da4897dcd8dbd296956d56868) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region import mark that would do nothing now fails the build: `render: 'static'` alone, `keep` on a hole, lake or live region, and a call-shaped schedule like `wake: 'visible(200px)'` (a media query is now media words around balanced conditions, everywhere a schedule is read).

- [#780](https://github.com/ogygiajs/ogygia/pull/780) [`71ff4c7`](https://github.com/ogygiajs/ogygia/commit/71ff4c7db1b6e2616b1589232a5f10dafe08bdfe) Thanks [@PuruVJ](https://github.com/PuruVJ)! - core: a region request (a hole's GET, its renewal, each hole of a batch) walks one state machine, so rendering or charging the render budget before its capability verifies cannot happen

- [#800](https://github.com/ogygiajs/ogygia/pull/800) [`a14a348`](https://github.com/ogygiajs/ogygia/commit/a14a3484fc8be188578444bb3486e64d5be054ae) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A deferred region's stylesheet leaves `<head>` with the page that used it, instead of one navigation later.

- [#1852](https://github.com/ogygiajs/ogygia/pull/1852) [`db542a7`](https://github.com/ogygiajs/ogygia/commit/db542a782a4e3546c342486c41a457fe9f5d2d94) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In dev, `region.snippet(snippet)` now freezes a snippet that writes elements; before, Svelte's dev element check found no component around it and the freeze threw.

- [#2040](https://github.com/ogygiajs/ogygia/pull/2040) [`411a3eb`](https://github.com/ogygiajs/ogygia/commit/411a3eb5f0705e232b14026c80f9942ef5103404) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole given a snippet prop now works in the browser, as it does on the server: created fresh in the browser it freezes the snippet to HTML itself, and hydrated on a csr page it keeps the server's frozen HTML, instead of throwing `prop_not_serializable`.
  A top-level island given a snippet prop and created fresh in the browser now freezes the snippet to HTML, as the server does, instead of throwing `prop_not_serializable`.

- [#2017](https://github.com/ogygiajs/ogygia/pull/2017) [`f54b0d7`](https://github.com/ogygiajs/ogygia/commit/f54b0d714fb6b6f6401ca2804ad9713881cb12ad) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region's relative `entry`, `src` and `endpoint` are pinned against the address its document was loaded at: a back taken before the runtime ran no longer points its island code one folder too deep.

- [#1199](https://github.com/ogygiajs/ogygia/pull/1199) [`fff7b91`](https://github.com/ogygiajs/ogygia/commit/fff7b91e7a34ea452513bc2b5a92ced99322cec5) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region whose `wake` is not a trigger now says so (`region_wake_unknown`, with the region and the value) as it falls back to waking on load.

- [#608](https://github.com/ogygiajs/ogygia/pull/608) [`67127a4`](https://github.com/ogygiajs/ogygia/commit/67127a4758c3de93897039a69b39a07938b82afa) Thanks [@PuruVJ](https://github.com/PuruVJ)! - - `@ogygia/core`: the runtime no longer carries the restore support for an app's own HTML pass (the restore report, a web component's class tokens through hydration, the answer restore hooks); apps without `@ogygia/rewrite` boot about 0.15 to 0.2 kB (brotli) smaller.
  - `@ogygia/rewrite`: `rewrite()` ships that support to the browser itself; `restore_markup_broken` and `restore_late` are its message codes.

- [#757](https://github.com/ogygiajs/ogygia/pull/757) [`a403024`](https://github.com/ogygiajs/ogygia/commit/a40302402759af13a9105fbc1e00d0eafed5441f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - core: the restorer never puts back an event-handler attribute, a `srcdoc` or a `javascript:` URL when it returns a host's attributes to Svelte's

- [#834](https://github.com/ogygiajs/ogygia/pull/834) [`725eb10`](https://github.com/ogygiajs/ogygia/commit/725eb10fc4f022416cd976645f13e6146392a7be) Thanks [@PuruVJ](https://github.com/PuruVJ)! - When the file of an island nested in another island fails to download once, the retry now asks again for the outer island's own file, so the outer island is no longer replaced by the nested one.

- [#1902](https://github.com/ogygiajs/ogygia/pull/1902) [`84489df`](https://github.com/ogygiajs/ogygia/commit/84489dfaa8916d5d515edd548a766c4948bacdb2) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page with declarative shadow DOM now works after a router navigation: its web components get their shadow roots, no `<template shadowrootmode>` is left inert, and its islands hydrate instead of being discarded. A host the navigation keeps (same element at the same place on both pages) keeps its live shadow root; give it a different `id` or `data-key` on each page to take the new page's render.

- [#2026](https://github.com/ogygiajs/ogygia/pull/2026) [`face75c`](https://github.com/ogygiajs/ogygia/commit/face75c956d1b3752724d761a2ccc18a553073ac) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A Back the visitor takes after a reload, before the router has started, no longer leaves the old page on screen under the new address: the router loads the page the address names.

- [#2025](https://github.com/ogygiajs/ogygia/pull/2025) [`7582a45`](https://github.com/ogygiajs/ogygia/commit/7582a4522d6e7d5f9e4c15a0952c781a14bc2954) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A context set with `createContext`'s setter (or ogygia's `setContext`) in a server-router page now reaches the islands on that page.
  A context set with ogygia's `setContext` reaches the page's islands when the server loads ogygia's handle module twice (the Vite dev server can), not only on the first request.

- [#447](https://github.com/ogygiajs/ogygia/pull/447) [`9807aa5`](https://github.com/ogygiajs/ogygia/commit/9807aa5658ffe0b1641db1575086324531a03360) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A click on a link whose page prefetch still waits for its turn sends that request at high priority, the visitor's, instead of the prefetch's low one.

- [#1022](https://github.com/ogygiajs/ogygia/pull/1022) [`dd93a29`](https://github.com/ogygiajs/ogygia/commit/dd93a292f2595549dccdac3ce79219055dfeb95f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/core`: a router return to a page within a minute shows its deferred regions from the answers already held, instead of asking the server for them again.

- [#859](https://github.com/ogygiajs/ogygia/pull/859) [`437e91b`](https://github.com/ogygiajs/ogygia/commit/437e91b816d97a760513b564ad443df4deb35868) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In dev and in `OGYGIA_RULES=1` builds, a new rule `rule_region_answer_behind` reports a deferred region that shows an older answer than the newest one its address holds.

- [#524](https://github.com/ogygiajs/ogygia/pull/524) [`9df2941`](https://github.com/ogygiajs/ogygia/commit/9df2941c220abfa13f559d333018605962259fa9) Thanks [@PuruVJ](https://github.com/PuruVJ)! - - `@ogygia/core`: a plugin's browser half subscribes to the runtime's moments with `defineClient({ hooks: { … } })` (region mounted, hydrated, failed, hole answered, navigated and the rest); a hook no plugin subscribes to is left out of the runtime, and `regionMount` / `regionUnmount` move inside `hooks`.
  - `@ogygia/devtools`: the profiler's beacon is part of devtools' browser half, so an app without devtools no longer carries it in its runtime.

- [#1886](https://github.com/ogygiajs/ogygia/pull/1886) [`1b756bf`](https://github.com/ogygiajs/ogygia/commit/1b756bf1ea08f1ab43d568662ff0bd3fb017f8dc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `html` and `attr` read a URL attribute's scheme the way a browser's URL parser does: a value a browser follows as a relative URL (a space before the colon, as in `javascript :x`, or a leading non-ASCII space) is kept, not replaced with `about:invalid#unsafe`; every value a browser would run as `javascript:`, `vbscript:` or `data:` is still refused.

- [#1898](https://github.com/ogygiajs/ogygia/pull/1898) [`adef9d0`](https://github.com/ogygiajs/ogygia/commit/adef9d08919ce50cf2febe520a3101cc8026cdef) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island prop that matches a page seed node only up to `-0` versus `0`, or an empty array slot versus `undefined`, now crosses as its own copy, so the island gets back exactly what it was given.

- [#718](https://github.com/ogygiajs/ogygia/pull/718) [`9ef66e4`](https://github.com/ogygiajs/ogygia/commit/9ef66e4666c9bf7d27e6ba9d58882d66d80b98d8) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The server honors `x-ogygia-known` (the regions a router navigation already shows) only when the app turned on `router: { serverDelta: true }`, and a page then answers with `Vary: x-ogygia-spa, x-ogygia-known`, so a shared cache never serves a copy with regions left out to a visitor who asked for the whole page.

- [#1201](https://github.com/ogygiajs/ogygia/pull/1201) [`ae5d636`](https://github.com/ogygiajs/ogygia/commit/ae5d636b066c730f68b028b49008b4367f98f8fd) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The server's request ports (the document tail, the page seed and late-region recorders, the context recorder, the devtools recorder, the request stats sink) are one per process, so a second copy of core in the server bundle reads what the handle installed instead of nothing.

- [#721](https://github.com/ogygiajs/ogygia/pull/721) [`a9072b3`](https://github.com/ogygiajs/ogygia/commit/a9072b35a5736f068bc72916ebf43f23d5f006ea) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region answer's `server-timing` (queue and render time) goes only to dev, a browser that turned devtools on, or the profiler's logged-in user; the profiler's beacon flag cookie now carries a value signed under the profiler secret, and a bare `1` no longer turns it on

- [#827](https://github.com/ogygiajs/ogygia/pull/827) [`5becc79`](https://github.com/ogygiajs/ogygia/commit/5becc79ed57f9bf6a0b016c7d178d22aa06fb31d) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A client navigation that removes one of two regions sharing one live object (a wired class instance, a store) no longer disposes that object while the other region stays on the page.

- [#990](https://github.com/ogygiajs/ogygia/pull/990) [`e5f7368`](https://github.com/ogygiajs/ogygia/commit/e5f73686d9087864b4212ef0f1b9452c9decac0d) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/core`: a stylesheet that islands under two different outer islands share stays in the head after a client navigation while any of those islands is still on the page. Before, it named only the first island and could go while the second still needed it. The page's tail now lists the other owners (`<script type="application/json" data-og-owners>`), and `data-og-owner` can name several islands, space-separated.

- [#979](https://github.com/ogygiajs/ogygia/pull/979) [`1398f5f`](https://github.com/ogygiajs/ogygia/commit/1398f5f3f3da843e2be9ad02bf9496e1196695eb) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Islands read the page seed, remote seed, page context and holes record only from the server's own response, not from a script of the same type the page's markup carries.

- [#1141](https://github.com/ogygiajs/ogygia/pull/1141) [`3132e4c`](https://github.com/ogygiajs/ogygia/commit/3132e4c83ffda5d264dc768f861527550bbfe942) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region snippet's slot is found by its id's exact text, with no selector built from it: an id with a quote or a bracket no longer throws or matches another slot, and its fallback marker escapes the id.

- [#1126](https://github.com/ogygiajs/ogygia/pull/1126) [`c94c8e0`](https://github.com/ogygiajs/ogygia/commit/c94c8e0cac5696051451aa136d0ced4139dda769) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A soft refresh (`invalidateAll`) while a navigation waits on the next page's stylesheet no longer takes that sheet out of the head: the navigation goes in as soon as the sheet loads, styled, instead of after the full 2 s wait and unstyled.

- [#784](https://github.com/ogygiajs/ogygia/pull/784) [`1497db2`](https://github.com/ogygiajs/ogygia/commit/1497db2a869884f7240cf82492df3c857cc6c1d3) Thanks [@PuruVJ](https://github.com/PuruVJ)! - core: a navigation never adopts a `meta http-equiv="set-cookie"` from a fetched page (beside `<base>` and refresh / CSP metas), and a dev and e2e rule (`rule_head_adopted`) says when the head gains any of them after the first document

- [#594](https://github.com/ogygiajs/ogygia/pull/594) [`0a40057`](https://github.com/ogygiajs/ogygia/commit/0a400570963a8bd5092afb4ad3458dce5878432a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In dev, a tab whose islands fail to load after a dependency re-optimize reloads once, not once per failing island.

- [#694](https://github.com/ogygiajs/ogygia/pull/694) [`4c99764`](https://github.com/ogygiajs/ogygia/commit/4c99764ea887eb4c5a38c6c39bdf1d6bfa768cd6) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/core`: every answer that reaches a region's address, applied or dropped as older, is now a move of a `stored-answer` machine, so `observe()`, a test's machine trace and devtools see each one.

- [#964](https://github.com/ogygiajs/ogygia/pull/964) [`3b77e25`](https://github.com/ogygiajs/ogygia/commit/3b77e255594c28459f2ed9d085c1b4a9be754327) Thanks [@PuruVJ](https://github.com/PuruVJ)! - ogygia is now built and tested on Svelte 5.57.3. On Svelte 5.56, a held region whose query fails after another one failed throws a TypeError from inside Svelte; upgrade to 5.57 to avoid it.

- [#1270](https://github.com/ogygiajs/ogygia/pull/1270) [`11e87f7`](https://github.com/ogygiajs/ogygia/commit/11e87f7689f7b6a6405437eae5bb4803281397d9) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The viewport tracker no longer keeps observing a region with no box of its own after it stops following it (for example once a navigation took the region off the page).

- [#1525](https://github.com/ogygiajs/ogygia/pull/1525) [`03b75ac`](https://github.com/ogygiajs/ogygia/commit/03b75ac4ec921b8c2b8fb4272a5ac787fade47d0) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The router reads the address bar for the page on screen, so a page script's own `history.replaceState` (stripping tracking params, or devtools' `?og-devtools=on|off` switch) no longer leaves it remembering the old address for a refresh, a fragment link or a back step.

- [#483](https://github.com/ogygiajs/ogygia/pull/483) [`721894d`](https://github.com/ogygiajs/ogygia/commit/721894d044f5d6baed64dd73707711026e4729d7) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole fetched on `interaction` and kept as a live region revalidates on load after a remount, instead of waiting on a media query named `interaction` that never matches.

- [#1479](https://github.com/ogygiajs/ogygia/pull/1479) [`c807794`](https://github.com/ogygiajs/ogygia/commit/c80779405740fba544d76e84c49996ec738ebb07) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In dev and rules builds, the hydration scheduler's count of waiting islands is checked against the islands it holds (`rule_turns_counted`), so a drift is said instead of leaving islands waiting.

- [#818](https://github.com/ogygiajs/ogygia/pull/818) [`08a09ed`](https://github.com/ogygiajs/ogygia/commit/08a09edeadf61984b39b56856af461844b227c67) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Leaving a page with two identical regions (same component, same props) now removes both of them; one of the pair no longer stays on the next page.

- [#1476](https://github.com/ogygiajs/ogygia/pull/1476) [`e29dc84`](https://github.com/ogygiajs/ogygia/commit/e29dc84c7430ba6fd724368056bf696a3233ef87) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In dev, a plain error thrown in ogygia's own code that nothing caught (a TypeError, say) now breaks `rule_failure_uncoded`, not only an `[ogygia]` message with no code.

- [#1505](https://github.com/ogygiajs/ogygia/pull/1505) [`8216703`](https://github.com/ogygiajs/ogygia/commit/8216703088485ac92e2da02f97d8c0d019d693d7) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A streamed `page.data` promise the page never resolved rejects with ogygia's coded error (`code: 'page_promise_unresolved'`), not a plain copy of its message.

- [#1729](https://github.com/ogygiajs/ogygia/pull/1729) [`d3fcc32`](https://github.com/ogygiajs/ogygia/commit/d3fcc3200f36838e6e6978cb032b8a6cf3b6e2b6) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Where there is no IntersectionObserver, a viewport watch still throws to its caller, but no longer leaves a broken tracker behind that fails every later watch and throws when the page's trackers end.

- [#448](https://github.com/ogygiajs/ogygia/pull/448) [`ba47506`](https://github.com/ogygiajs/ogygia/commit/ba47506cb79582a2cbe1d119d9d3952124e69676) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region with no box of its own (its content is `position: fixed`, or it is `display: contents`) with a `visible` schedule now wakes, fetches and takes its hydrate turn when what it renders is on screen, as its download's priority already said; it waited for its own empty box before.

- [#495](https://github.com/ogygiajs/ogygia/pull/495) [`6be3ece`](https://github.com/ogygiajs/ogygia/commit/6be3ece487c63c91051cc0546a12f6c981c7b3d6) Thanks [@PuruVJ](https://github.com/PuruVJ)! - ogygia's generated modules answer only to `ogygia:<realm>/…` ids now; the old `virtual:ogygia/…` ids are gone, and a portable snippet's scoped class names change once with its new id.

- [#493](https://github.com/ogygiajs/ogygia/pull/493) [`42129af`](https://github.com/ogygiajs/ogygia/commit/42129af9753cd074e4ce783f2b2be8859bc56cc1) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A build fails with `virtual_wrong_realm` when one of ogygia's server modules would reach the browser bundle (or a browser module the server bundle), at import time and again over the finished bundle.

- [#489](https://github.com/ogygiajs/ogygia/pull/489) [`b3bf281`](https://github.com/ogygiajs/ogygia/commit/b3bf28102036bee21e946120f49d1bf1719b69ce) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An import of a `virtual:ogygia/…` module that does not exist now fails with the `virtual_unknown` message, instead of an unresolved-import error from the bundler.

- [#492](https://github.com/ogygiajs/ogygia/pull/492) [`e858ae2`](https://github.com/ogygiajs/ogygia/commit/e858ae231926aa678b7b619d52e1fcec7333e714) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The build serves one module per realm, `ogygia:server`, `ogygia:boot` and `ogygia:region`, with named exports, and `ogygia/types` declares them, generated from the module table so each type is read off the code that makes the value.

- [#1644](https://github.com/ogygiajs/ogygia/pull/1644) [`77b4f8c`](https://github.com/ogygiajs/ogygia/commit/77b4f8c36e2c31cec535e8ce489b805b0bc6ecd4) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A view-transition name that only the next page has comes back on its element once a client navigation's transition settles, so the next navigation between two such pages animates it again.

- [#1180](https://github.com/ogygiajs/ogygia/pull/1180) [`5b7f197`](https://github.com/ogygiajs/ogygia/commit/5b7f197b800e74b1bba759a171b7006dfa54c0fc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region whose `wake` is not a trigger (a typo like `visable`, or a value computed at runtime through `region()`'s options) now wakes on load, as an unknown fetch schedule already did. It was taken for a media query that never matches, so the region never woke.

- [#1087](https://github.com/ogygiajs/ogygia/pull/1087) [`5442971`](https://github.com/ogygiajs/ogygia/commit/54429719a66e13b6c194a6e55c95fd66eda08f3f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A router prefetch no longer imports a lake's or a server-only hole's entry as a module: the page asked the server for `/<region id>` twice and ended in `chunk_reload_needed` (a hole nested in an island, after a client navigation).

- [#1311](https://github.com/ogygiajs/ogygia/pull/1311) [`779fa59`](https://github.com/ogygiajs/ogygia/commit/779fa59fbcb644bb72076a83c54b96a45bf57e00) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A kept region whose next page's props carry a live value the build did not predict now shows those props after the navigation: the runtime loads the wire codec first, instead of silently keeping the old props.

- [#1311](https://github.com/ogygiajs/ogygia/pull/1311) [`779fa59`](https://github.com/ogygiajs/ogygia/commit/779fa59fbcb644bb72076a83c54b96a45bf57e00) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island whose props carry a live value the build did not predict (a forwarded `children`, a snippet passed as a prop, a spread of `$props()`) now hydrates: the runtime loads the wire codec when that island wakes, instead of failing with "wired prop but no wire feature". Builds that already ship the codec are unchanged.

- [#812](https://github.com/ogygiajs/ogygia/pull/812) [`4282ea0`](https://github.com/ogygiajs/ogygia/commit/4282ea0027362d775469ced8ff9ae7a1c198fb19) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region whose props carry a wired class, a store or an og.$ function keeps the same `data-og-fp` from one server render to the next, so a navigation that keeps it on screen keeps it mounted with its state, and the server-delta render can skip it.

- [#983](https://github.com/ogygiajs/ogygia/pull/983) [`f3f8389`](https://github.com/ogygiajs/ogygia/commit/f3f8389b4601f54323b0d6915c255ed596d9e076) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/core`: a server island inside a server island that wakes (`render: 'deferred', wake`, or a held region with a schedule) shows after the outer one wakes, instead of going blank. The outer hole's signed address now says it wakes (`&w=1`), and the endpoint renders its answer the way the browser hydrates it.
- Updated dependencies [[`95ed95c`](https://github.com/ogygiajs/ogygia/commit/95ed95c9b5fcd3a9c32348ff7e80e782140ce6ab), [`1b69b9f`](https://github.com/ogygiajs/ogygia/commit/1b69b9ff9294af4db2d2104458375affdb0885e2), [`0a1e115`](https://github.com/ogygiajs/ogygia/commit/0a1e1151775fb5a68dc0e920e063a541860a9305), [`34420d0`](https://github.com/ogygiajs/ogygia/commit/34420d0f0aa96eade1e00bab836bbb612b1c5bed), [`40b91ab`](https://github.com/ogygiajs/ogygia/commit/40b91ab2ba808b29b6586972a214ee5869d743bb), [`1e7c5d4`](https://github.com/ogygiajs/ogygia/commit/1e7c5d43025453572a06e6550dfd084e401cccea), [`34420d0`](https://github.com/ogygiajs/ogygia/commit/34420d0f0aa96eade1e00bab836bbb612b1c5bed), [`0ba97e8`](https://github.com/ogygiajs/ogygia/commit/0ba97e82d2caf38110fea69b15f9d285e43cbbb1), [`382525a`](https://github.com/ogygiajs/ogygia/commit/382525a5375c5716bfde101f689fe0eea7e95def), [`8cf2b7d`](https://github.com/ogygiajs/ogygia/commit/8cf2b7d67f01034a76333496d307c8a522b79852), [`1c7580f`](https://github.com/ogygiajs/ogygia/commit/1c7580fa8a640486254c585b1849a1b491084a1a), [`c4f48c3`](https://github.com/ogygiajs/ogygia/commit/c4f48c3e5a689b8a146fa4a060c21192f1dea8ad), [`6d0a5cb`](https://github.com/ogygiajs/ogygia/commit/6d0a5cbab7acd66761c0aaab0e24d94e3ea852c6), [`34420d0`](https://github.com/ogygiajs/ogygia/commit/34420d0f0aa96eade1e00bab836bbb612b1c5bed), [`59fef58`](https://github.com/ogygiajs/ogygia/commit/59fef58cadfae4e27ff8e0e74e1716ab8c2b422e), [`c9d5323`](https://github.com/ogygiajs/ogygia/commit/c9d53230ca08bdb858723330f442a66e6902e8c4), [`e3b6b5f`](https://github.com/ogygiajs/ogygia/commit/e3b6b5f0957b5b46dd8810baef988825cb6733a5), [`5c16332`](https://github.com/ogygiajs/ogygia/commit/5c16332e880dd1cc35c3a6120fd5534a547af6ff), [`4d0d5bb`](https://github.com/ogygiajs/ogygia/commit/4d0d5bb3a7534ccf88ec9fe7f5595caffce3b003), [`b97908b`](https://github.com/ogygiajs/ogygia/commit/b97908ba1fcacd34ec2ac2b95de0ffdc27cbb5ba), [`9b9f253`](https://github.com/ogygiajs/ogygia/commit/9b9f253baf604bc8783414ed86d79e086a095878), [`7c9ef65`](https://github.com/ogygiajs/ogygia/commit/7c9ef65cdb046f503ffa571d5bd6e09ed294026f), [`b6b930e`](https://github.com/ogygiajs/ogygia/commit/b6b930e1d4620e543965b187e47a4b059fd62718)]:
  - @ogygia/machine@0.14.0

## 0.13.1

### Patch Changes

- [#454](https://github.com/ogygiajs/ogygia/pull/454) [`b954d0a`](https://github.com/ogygiajs/ogygia/commit/b954d0a4f010117b6aadf5d8562f062012845231) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A shared chunk that fails to download on a large page (one whose resource timing buffer is already full) is asked for again once and then said once with `chunk_reload_needed`, instead of being retried on every wake without the message.

- [#455](https://github.com/ogygiajs/ogygia/pull/455) [`00f367d`](https://github.com/ogygiajs/ogygia/commit/00f367d7d2fe14acf3e4eeb112535312850427f9) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island clicked before it wakes no longer waits for the click-replay code to download: that small chunk is fetched as background work once an island is armed (after the page's critical resources), instead of at the click.

- [#456](https://github.com/ogygiajs/ogygia/pull/456) [`2edf97e`](https://github.com/ogygiajs/ogygia/commit/2edf97e0a62db53cc5dbe644812d70d043efdba8) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Back and Forward land exactly where the page was left when a region above that position gets its height after the page is swapped in: the scroll is held there while the page lays out, until the visitor scrolls or interacts.

- [#453](https://github.com/ogygiajs/ogygia/pull/453) [`16302da`](https://github.com/ogygiajs/ogygia/commit/16302da608d6fa3b0a67fd1062d29bffbc0a82c5) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A router navigation between pages at different URL depths asks for the next page's stylesheets (and every other head URL) at the next page's address, not resolved against the page being left.

## 0.13.0

### Minor Changes

- [#174](https://github.com/ogygiajs/ogygia/pull/174) [`413e77f`](https://github.com/ogygiajs/ogygia/commit/413e77f339c19a394ea7582685ed04d5858bf352) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page discloses which ogygia it runs on `window.__ogygia.v` (a Set of versions, as Svelte's `window.__svelte.v`), on csr=false and csr=true pages alike.

- [#175](https://github.com/ogygiajs/ogygia/pull/175) [`a99a49a`](https://github.com/ogygiajs/ogygia/commit/a99a49a724ecd61ee0e1388a4e659732a73f5939) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Every ogygia error and warning has a code and a page at `ogygiajs.dev/e/<code>`: dev prints the wording and the link, a production build prints the link alone (`[ogygia] https://ogygiajs.dev/e/<code>?<args>`), so the wording stays out of the client and server bundles.

### Patch Changes

- [#226](https://github.com/ogygiajs/ogygia/pull/226) [`019b77e`](https://github.com/ogygiajs/ogygia/commit/019b77ebd374f94dfd1df3628f7ad59b314b864c) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In dev, a barrel saved while a transform resolves through it is built again: the build in flight stores nothing and its callers get the new export map, instead of imports rewritten to the old files until the next edit ([#200](https://github.com/ogygiajs/ogygia/issues/200)).

- [#258](https://github.com/ogygiajs/ogygia/pull/258) [`734c4c5`](https://github.com/ogygiajs/ogygia/commit/734c4c53388327aa7deb2ddd3caa1c7ec93509ba) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Barrel imports in dev now resolve each leaf with the environment that asked: a leaf the client and the server resolve to different files (by conditions) no longer gets the other one's file, from a transform running at the same time or from the cached barrel map ([#252](https://github.com/ogygiajs/ogygia/issues/252)).

- [#256](https://github.com/ogygiajs/ogygia/pull/256) [`25ab8c7`](https://github.com/ogygiajs/ogygia/commit/25ab8c70c2d6faaab6a21294b66d0ef14421811f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A batch hole stream whose visitor leaves now stops: the holes not rendered yet never render or take a render slot, and the answers that land after it are dropped instead of thrown into the closed stream ([#245](https://github.com/ogygiajs/ogygia/issues/245)).

- [#316](https://github.com/ogygiajs/ogygia/pull/316) [`da577ee`](https://github.com/ogygiajs/ogygia/commit/da577eee8a20d7b8b75bbb3ab86ff110b796b60e) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A batch of a page's holes stops when the visitor leaves the page (or when the navigation that started it is called off), and every way a batch ends lets go of its answer's body, the server's end mark included.

- [#223](https://github.com/ogygiajs/ogygia/pull/223) [`ad8a29a`](https://github.com/ogygiajs/ogygia/commit/ad8a29a298815800489266abd331a84476e38f0f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A batch stream that goes quiet for 10 seconds is given up: the holes it still owes fetch on their own instead of keeping their fallback forever ([#214](https://github.com/ogygiajs/ogygia/issues/214)).

- [#225](https://github.com/ogygiajs/ogygia/pull/225) [`29d8553`](https://github.com/ogygiajs/ogygia/commit/29d8553c9976d34cb39979f37eaedec84767e8b0) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The profiler's visit beacons no longer take the first tab switch for the page leaving: coming back to the tab or a back/forward cache restore opens the visit again, so later navigations, interactions and shifts go out with the next hide, and the standalone beacon sends no copy after its final visit ([#209](https://github.com/ogygiajs/ogygia/issues/209)).

- [#256](https://github.com/ogygiajs/ogygia/pull/256) [`25ab8c7`](https://github.com/ogygiajs/ogygia/commit/25ab8c70c2d6faaab6a21294b66d0ef14421811f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Concurrent requests for one cached hole (a `maxAge` region) now share one render instead of each rendering it and taking a render slot; a failed render fails the requests that joined it and is not stored ([#244](https://github.com/ogygiajs/ogygia/issues/244)).

- [#321](https://github.com/ogygiajs/ogygia/pull/321) [`17e009a`](https://github.com/ogygiajs/ogygia/commit/17e009ad985e6cda5ca371cd46e65f003c387471) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An app's callback that throws (a `beforeNavigate` or `afterNavigate` hook, a page store subscriber, a ref watcher or disposer, a source receipt seam, a devtools sink) now reaches the page's error handler (`reportError`), or the console on a server, instead of being dropped; the others still run.

- [#265](https://github.com/ogygiajs/ogygia/pull/265) [`ee66652`](https://github.com/ogygiajs/ogygia/commit/ee66652b87dc8b1ef6617ef61e0ead2d80ebba1f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A lazy chunk whose own dependency failed to download is asked for again once, not on every later wake: the runtime then says once that the page needs a reload (`chunk_reload_needed`), and a runtime that fails to load at all now says so too (`runtime_load_failed`) ([#262](https://github.com/ogygiajs/ogygia/issues/262)).

- [#317](https://github.com/ogygiajs/ogygia/pull/317) [`7f64cd1`](https://github.com/ogygiajs/ogygia/commit/7f64cd158fa6708561643990a45f99c5a7dba059) Thanks [@PuruVJ](https://github.com/PuruVJ)! - On a Kit-hydrated page, a custom element Kit removes (and mounts anew) leaves the class watch, and the watch's observer goes once no host is left, instead of holding the removed hosts for good ([#281](https://github.com/ogygiajs/ogygia/issues/281)).

- [#186](https://github.com/ogygiajs/ogygia/pull/186) [`01dc5b9`](https://github.com/ogygiajs/ogygia/commit/01dc5b99c13cba0e30a96b0ff765865096a76dca) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Compiling a page with many regions is up to 1.9x faster: each region import no longer walks the whole file again to learn whether it is used.

- [#302](https://github.com/ogygiajs/ogygia/pull/302) [`a39c26f`](https://github.com/ogygiajs/ogygia/commit/a39c26f10aee2337f9b5bd89288256db7f994ee6) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A waking region no longer searches the whole page for a script that needs devalue: the page is asked once, and again only when new markup comes in, so a 250-region page spends about 0.2 ms on it instead of about 48 ms.

- [#169](https://github.com/ogygiajs/ogygia/pull/169) [`e8cd9f7`](https://github.com/ogygiajs/ogygia/commit/e8cd9f7b9cf0695c4d287283d34ce258ef71c10a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page whose islands get plain JSON props no longer downloads devalue: it loads only when a props sidecar, the page seed or page facts are in devalue's lane, beside the hydrate code (about 2 KB brotli off each island page of the benchmark).

- [#265](https://github.com/ogygiajs/ogygia/pull/265) [`ee66652`](https://github.com/ogygiajs/ogygia/commit/ee66652b87dc8b1ef6617ef61e0ead2d80ebba1f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A click on an island before it is live now acts once, when it wakes: the island waits for what replays the click before it goes live, instead of letting the replay come in later, beside the visitor's next click ([#260](https://github.com/ogygiajs/ogygia/issues/260)).

- [#256](https://github.com/ogygiajs/ogygia/pull/256) [`25ab8c7`](https://github.com/ogygiajs/ogygia/commit/25ab8c70c2d6faaab6a21294b66d0ef14421811f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An exposure sink that rejects no longer crashes the server: the failure is logged with a message code, and the sink's send is handed to the platform's `waitUntil` when it has one, so serverless instances no longer cut exposures off. The response never waits for the send ([#243](https://github.com/ogygiajs/ogygia/issues/243)).

- [#384](https://github.com/ogygiajs/ogygia/pull/384) [`4da8fe4`](https://github.com/ogygiajs/ogygia/commit/4da8fe43af2706401bd54d9f46f87dc15e385960) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In Firefox a chunk or island file whose download was dropped is asked for again under a fresh URL, as in the other browsers: a resource-timing status of 0 now reads as no response ([#388](https://github.com/ogygiajs/ogygia/issues/388)).

- [#187](https://github.com/ogygiajs/ogygia/pull/187) [`b46798f`](https://github.com/ogygiajs/ogygia/commit/b46798f90c26830c7f4eab0daf64602dee89edaa) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The build's flag inventory takes time in line with a module's size: each flag's line is found from one pass over the file, not counted again from the top.

- [#340](https://github.com/ogygiajs/ogygia/pull/340) [`24c6592`](https://github.com/ogygiajs/ogygia/commit/24c65929db2850cb4923309fce2a23316ff26b56) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A heading the router focused gives its `tabindex` back when focus leaves it, even after a second navigation focused it again meanwhile (a refresh in place at its `#hash`), or when it is kept across the navigation inside an island: it no longer stays in the tab order with `tabindex="-1"` for good ([#278](https://github.com/ogygiajs/ogygia/issues/278)).

- [#253](https://github.com/ogygiajs/ogygia/pull/253) [`b60df97`](https://github.com/ogygiajs/ogygia/commit/b60df977471b64de3e40e1a99ff083057ff82da0) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A forced refresh at an address a navigation batch reserved no longer orphans the holes that joined the batch: they wait on the refresh, which settles them with the first frame written there or fails them with its own error, and a hole that binds after the batch ended fetches on its own ([#233](https://github.com/ogygiajs/ogygia/issues/233)).

- [#253](https://github.com/ogygiajs/ogygia/pull/253) [`b60df97`](https://github.com/ogygiajs/ogygia/commit/b60df977471b64de3e40e1a99ff083057ff82da0) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page's form restore window ends when the visitor goes on: fields restored on a page no longer leak into the next page's islands within 5 s ([#235](https://github.com/ogygiajs/ogygia/issues/235)).

- [#324](https://github.com/ogygiajs/ogygia/pull/324) [`7b35e33`](https://github.com/ogygiajs/ogygia/commit/7b35e332fe548cf08cc9f0607496c81eda7dc519) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A router navigation after another one that brought Kit's FOUC `<style>` goes in as well, instead of throwing inside the head merge and loading the page whole.

- [#253](https://github.com/ogygiajs/ogygia/pull/253) [`b60df97`](https://github.com/ogygiajs/ogygia/commit/b60df977471b64de3e40e1a99ff083057ff82da0) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The newest frame a region gets paints last: an older live tick or hole refresh still waiting for its stylesheet no longer paints over a newer one that needed none ([#231](https://github.com/ogygiajs/ogygia/issues/231)).

- [#305](https://github.com/ogygiajs/ogygia/pull/305) [`e605070`](https://github.com/ogygiajs/ogygia/commit/e6050700637374f5e62d8601c0402ce98be2ffa4) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region refresh that starts while a first fetch of the same hole is still out stops that fetch, and the regions that waited on it get the refreshed HTML.

- [#303](https://github.com/ogygiajs/ogygia/pull/303) [`7a4bde1`](https://github.com/ogygiajs/ogygia/commit/7a4bde1d594eb9779bd06ed7f207278068fdf352) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hydrating region records its `<head>` content from what it added, not by copying and scanning the whole `<head>`: on a 250-region page with a large head this takes about 0.15 ms instead of about 58 ms.

- [#411](https://github.com/ogygiajs/ogygia/pull/411) [`537c7f3`](https://github.com/ogygiajs/ogygia/commit/537c7f34e9c11debee5489c7962fa4aa3cb55a11) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole that loads at once is now asked for once in every browser, including Safari: before, Safari asked twice.

- [#339](https://github.com/ogygiajs/ogygia/pull/339) [`f693f50`](https://github.com/ogygiajs/ogygia/commit/f693f506195904eba4efab88708d08f99a168f2a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole's island with `wake: 'interaction'` wakes on the visitor's first press or key when the hole's own `when` is another schedule; it used to be armed as the hole's on-demand fetch, which never fired, and stayed server markup for good ([#338](https://github.com/ogygiajs/ogygia/issues/338)).

- [#223](https://github.com/ogygiajs/ogygia/pull/223) [`ad8a29a`](https://github.com/ogygiajs/ogygia/commit/ad8a29a298815800489266abd331a84476e38f0f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole's fetch, its answer and its island's wake are machines: an island wakes whoever fetched its answer, a kept fallback that later gets an answer wakes too, a failed refetch no longer marks the next answer a refresh, a region with two schedules drops both when it leaves, and an interaction island that fails to wake says so ([#206](https://github.com/ogygiajs/ogygia/issues/206)).

- [#339](https://github.com/ogygiajs/ogygia/pull/339) [`f693f50`](https://github.com/ogygiajs/ogygia/commit/f693f506195904eba4efab88708d08f99a168f2a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole put back on the page after a while off it shows its answer again and wakes its island, instead of showing nothing (its island had taken its markup with it) or keeping an island nothing wakes, once the frame store let the answer go ([#336](https://github.com/ogygiajs/ogygia/issues/336)).

- [#223](https://github.com/ogygiajs/ogygia/pull/223) [`ad8a29a`](https://github.com/ogygiajs/ogygia/commit/ad8a29a298815800489266abd331a84476e38f0f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A renewed hole capability belongs to its address: every copy of the hole that took the answer moves onto it, not only the one that fetched ([#213](https://github.com/ogygiajs/ogygia/issues/213)).

- [#223](https://github.com/ogygiajs/ogygia/pull/223) [`ad8a29a`](https://github.com/ogygiajs/ogygia/commit/ad8a29a298815800489266abd331a84476e38f0f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A copy of a hole that leaves the page gives up only its own place in the shared fetch: its twin's retry is no longer cancelled, and a twin that joined a batch no longer waits forever ([#205](https://github.com/ogygiajs/ogygia/issues/205)).

- [#173](https://github.com/ogygiajs/ogygia/pull/173) [`e7c31c0`](https://github.com/ogygiajs/ogygia/commit/e7c31c0d32dae5a525c417b9d3936bc3775f5b10) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Islands hydrate the component itself instead of through a wrapper component: an island page ships less Svelte (about 0.3–0.4 KB brotli), and a placed island's server markup carries one marker pair fewer.

- [#253](https://github.com/ogygiajs/ogygia/pull/253) [`b60df97`](https://github.com/ogygiajs/ogygia/commit/b60df977471b64de3e40e1a99ff083057ff82da0) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region put back while its island loads wakes once, and the old run's failure no longer reaches the new visit: no error logged against the new module, no failure report, its drift watch and scheduler place kept ([#230](https://github.com/ogygiajs/ogygia/issues/230)).

- [#387](https://github.com/ogygiajs/ogygia/pull/387) [`4a45161`](https://github.com/ogygiajs/ogygia/commit/4a451615e0e64816660a95d33c596c6fe5de1dcc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region or hole answer is parsed in a document with no browsing context, so no engine builds its custom elements before the restore (Firefox 159 did, and the page showed a component's server render twice); a host a component runtime upgraded first keeps its own root, gets its light DOM back without the server's copy, and says `restore_late` in every build ([#382](https://github.com/ogygiajs/ogygia/issues/382)).

- [#253](https://github.com/ogygiajs/ogygia/pull/253) [`b60df97`](https://github.com/ogygiajs/ogygia/commit/b60df977471b64de3e40e1a99ff083057ff82da0) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An early-click capture ends only its own arming: a region put back while its first wake loaded keeps catching clicks, and the old capture no longer replays its clicks onto the new visit ([#232](https://github.com/ogygiajs/ogygia/issues/232)).

- [#265](https://github.com/ogygiajs/ogygia/pull/265) [`ee66652`](https://github.com/ogygiajs/ogygia/commit/ee66652b87dc8b1ef6617ef61e0ead2d80ebba1f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island whose own file fails to download is asked for again under a fresh URL, at once and by every later wake, like the runtime's lazy chunks: one dropped download no longer leaves the island, and every island of that file, dead for the tab ([#261](https://github.com/ogygiajs/ogygia/issues/261)).

- [#305](https://github.com/ogygiajs/ogygia/pull/305) [`e605070`](https://github.com/ogygiajs/ogygia/commit/e6050700637374f5e62d8601c0402ce98be2ffa4) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Two islands of one file whose download fails together share one retry, so the module loads once instead of twice ([#271](https://github.com/ogygiajs/ogygia/issues/271)).

- [#333](https://github.com/ogygiajs/ogygia/pull/333) [`865eb55`](https://github.com/ogygiajs/ogygia/commit/865eb5534698c803db04195941f05e094a37110b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The dev rule that no shared work keeps a failure now checks what is kept now: once that failure is dropped or replaced, it no longer reports it again ([#330](https://github.com/ogygiajs/ogygia/issues/330)).

- [#317](https://github.com/ogygiajs/ogygia/pull/317) [`7f64cd1`](https://github.com/ogygiajs/ogygia/commit/7f64cd158fa6708561643990a45f99c5a7dba059) Thanks [@PuruVJ](https://github.com/PuruVJ)! - On a Kit-hydrated page, the wait for Kit's page ends once no island waits for it: an island that leaves the page while it waits no longer keeps the wait going (its timers and its watch of Kit's page).

- [#317](https://github.com/ogygiajs/ogygia/pull/317) [`7f64cd1`](https://github.com/ogygiajs/ogygia/commit/7f64cd158fa6708561643990a45f99c5a7dba059) Thanks [@PuruVJ](https://github.com/PuruVJ)! - On a global that refuses an accessor on Kit's page symbol, an island waiting for Kit's page now hydrates once Kit publishes it, instead of waiting for good.

- [#223](https://github.com/ogygiajs/ogygia/pull/223) [`ad8a29a`](https://github.com/ogygiajs/ogygia/commit/ad8a29a298815800489266abd331a84476e38f0f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The islands inside a remounted swr lake wake once its refresh lands, not only when the refresh fails ([#204](https://github.com/ogygiajs/ogygia/issues/204)).

- [#321](https://github.com/ogygiajs/ogygia/pull/321) [`17e009a`](https://github.com/ogygiajs/ogygia/commit/17e009ad985e6cda5ca371cd46e65f003c387471) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An inline island a client navigation created whose code fails to load now prints `island_load_failed`, instead of rendering nothing without a word.

- [#384](https://github.com/ogygiajs/ogygia/pull/384) [`4da8fe4`](https://github.com/ogygiajs/ogygia/commit/4da8fe43af2706401bd54d9f46f87dc15e385960) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island file that 404s is no longer asked for again under a fresh URL when the browser's timing entry for it lands late (Firefox on a busy machine): the loader waits for the entry, up to a second.

- [#215](https://github.com/ogygiajs/ogygia/pull/215) [`a7ce10d`](https://github.com/ogygiajs/ogygia/commit/a7ce10df35b3a79365dfff98687ed934215e8a36) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A lazy runtime chunk (the hydrate core, devalue, the interaction replay) that fails to download is asked for again under a fresh URL, so one dropped request no longer leaves every later island wake in the tab dead ([#201](https://github.com/ogygiajs/ogygia/issues/201)).

- [#187](https://github.com/ogygiajs/ogygia/pull/187) [`b46798f`](https://github.com/ogygiajs/ogygia/commit/b46798f90c26830c7f4eab0daf64602dee89edaa) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Finding the images that downloaded beside a page's largest paint takes time in line with its images.

- [#223](https://github.com/ogygiajs/ogygia/pull/223) [`ad8a29a`](https://github.com/ogygiajs/ogygia/commit/ad8a29a298815800489266abd331a84476e38f0f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A live region is one machine: a tick that comes while its island hydrates no longer mounts a second island, turning static disposes the island, and turning interactive stops the static morph ([#211](https://github.com/ogygiajs/ogygia/issues/211)).

- [#339](https://github.com/ogygiajs/ogygia/pull/339) [`f693f50`](https://github.com/ogygiajs/ogygia/commit/f693f506195904eba4efab88708d08f99a168f2a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A live region put back on the page goes on in its last tick's mode: a static one follows the writes at its address again, an interactive one hydrates its island again, instead of both stopping until the next tick ([#337](https://github.com/ogygiajs/ogygia/issues/337)).

- [#315](https://github.com/ogygiajs/ogygia/pull/315) [`7e7c047`](https://github.com/ogygiajs/ogygia/commit/7e7c047524989498dc272c05c144c377813fac93) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/core`: draining the load queue reads each waiting download's class once instead of sorting the whole queue every time a download ends, so a big page spends less time picking what to fetch next, in the same order.

- [#339](https://github.com/ogygiajs/ogygia/pull/339) [`f693f50`](https://github.com/ogygiajs/ogygia/commit/f693f506195904eba4efab88708d08f99a168f2a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region that leaves the page before its `load` schedule fires starts nothing: no fetch of a hole's answer off the page (which then gave up and reported a failure), and no wake of its island ([#335](https://github.com/ogygiajs/ogygia/issues/335)).

- [#360](https://github.com/ogygiajs/ogygia/pull/360) [`64431ac`](https://github.com/ogygiajs/ogygia/commit/64431aca593a1e642308ca5413803841c9846ca4) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region's mailbox runs any number of events queued in one turn on a flat stack, instead of overflowing it after a few thousand sync ones ([#342](https://github.com/ogygiajs/ogygia/issues/342)).

- [#339](https://github.com/ogygiajs/ogygia/pull/339) [`f693f50`](https://github.com/ogygiajs/ogygia/commit/f693f506195904eba4efab88708d08f99a168f2a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region whose element leaves the page while one of its waits is queued behind another event ends that wait with `STALE`, instead of leaving it (and the wake or live tick around it) unsettled for good ([#373](https://github.com/ogygiajs/ogygia/issues/373)).

- [#360](https://github.com/ogygiajs/ogygia/pull/360) [`64431ac`](https://github.com/ogygiajs/ogygia/commit/64431aca593a1e642308ca5413803841c9846ca4) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region's mailbox hands each handler a turn of its own: a wait from a handler that does not hold the turn (two waits at once, a timer it left behind) no longer ends another handler's turn and lets two events of one element run at once ([#341](https://github.com/ogygiajs/ogygia/issues/341)).

- [#316](https://github.com/ogygiajs/ogygia/pull/316) [`da577ee`](https://github.com/ogygiajs/ogygia/commit/da577eee8a20d7b8b75bbb3ab86ff110b796b60e) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A navigation called off before its swap (back pressed, a link to the page on screen) takes the next page's stylesheets it put in the head out again, and stops waiting for them at once, instead of leaving them to style the page on screen ([#267](https://github.com/ogygiajs/ogygia/issues/267)).

- [#216](https://github.com/ogygiajs/ogygia/pull/216) [`e788339`](https://github.com/ogygiajs/ogygia/commit/e7883395dfde86ed2d01a3fa87440589e634c866) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Two links clicked while the router chunk downloads: the last one wins, not the first ([#203](https://github.com/ogygiajs/ogygia/issues/203)).

- [#324](https://github.com/ogygiajs/ogygia/pull/324) [`7b35e33`](https://github.com/ogygiajs/ogygia/commit/7b35e332fe548cf08cc9f0607496c81eda7dc519) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The next page's stylesheets load inert while a navigation waits, and style the page only once it goes in: a sheet that arrived first no longer styles the page still on screen ([#267](https://github.com/ogygiajs/ogygia/issues/267)).

- [#324](https://github.com/ogygiajs/ogygia/pull/324) [`7b35e33`](https://github.com/ogygiajs/ogygia/commit/7b35e332fe548cf08cc9f0607496c81eda7dc519) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A navigation whose swap throws (with or without a view transition), or whose devalue fails to load, now ends and goes to the browser with its error said, instead of staying in flight or finishing as if the page went in ([#276](https://github.com/ogygiajs/ogygia/issues/276)).

- [#316](https://github.com/ogygiajs/ogygia/pull/316) [`da577ee`](https://github.com/ogygiajs/ogygia/commit/da577eee8a20d7b8b75bbb3ab86ff110b796b60e) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The page facts a hole's answer brings are its page's: a navigation that swaps the next page in before any island woke no longer merges them over the next page's `page.data` ([#269](https://github.com/ogygiajs/ogygia/issues/269)).

- [#298](https://github.com/ogygiajs/ogygia/pull/298) [`28e957d`](https://github.com/ogygiajs/ogygia/commit/28e957d1542aa8a4864e0c865e05b282383dcaed) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A value the page seed cannot carry (a function, a symbol, an unknown class) is left out where it sits, so regions still get the rest of `page.data`, `form` and `error` instead of `undefined`.

- [#370](https://github.com/ogygiajs/ogygia/pull/370) [`9272db9`](https://github.com/ogygiajs/ogygia/commit/9272db994d85da6bbb68e0220f7087db4ad4e4a2) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A streamed `$page.data` promise whose value throws as it is staged (a getter that throws) now fails that promise's `{#await}` instead of keeping the response open for good; the other promises still stream and the stream closes ([#367](https://github.com/ogygiajs/ogygia/issues/367)).

- [#321](https://github.com/ogygiajs/ogygia/pull/321) [`17e009a`](https://github.com/ogygiajs/ogygia/commit/17e009ad985e6cda5ca371cd46e65f003c387471) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page made for one browser (devtools events, the profiler's beacon) whose headers cannot be changed now prints `personal_response_unmarked`, instead of going out without `private, no-store` and without a word.

- [#221](https://github.com/ogygiajs/ogygia/pull/221) [`a5d28b0`](https://github.com/ogygiajs/ogygia/commit/a5d28b07f9b778c6d37c016a227ecaae6b8f67b6) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A plugin's shared `ask` hook throws when no implementation answered and one threw, instead of answering `undefined` as if nobody knew ([#198](https://github.com/ogygiajs/ogygia/issues/198)).

- [#321](https://github.com/ogygiajs/ogygia/pull/321) [`17e009a`](https://github.com/ogygiajs/ogygia/commit/17e009ad985e6cda5ca371cd46e65f003c387471) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A plugin's `done` that throws, or whose work fails after the response, now prints `plugin_hook_failed` with the error, instead of nothing; the response still never fails on it.

- [#258](https://github.com/ogygiajs/ogygia/pull/258) [`734c4c5`](https://github.com/ogygiajs/ogygia/commit/734c4c53388327aa7deb2ddd3caa1c7ec93509ba) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A dev edit that runs a plugin's server half again no longer leaves its old run in the shared hooks: the plugins of the run before leave first, so `notify` reaches only the current ones and `ask` answers from them ([#251](https://github.com/ogygiajs/ogygia/issues/251)).

- [#381](https://github.com/ogygiajs/ogygia/pull/381) [`debb73b`](https://github.com/ogygiajs/ogygia/commit/debb73b3894e1f0b3286291bbdd4c7da404aee7e) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The browser runtime no longer ships the server's render and stream deadlines: each named retry policy is kept only where its code reads it.

- [#216](https://github.com/ogygiajs/ogygia/pull/216) [`e788339`](https://github.com/ogygiajs/ogygia/commit/e7883395dfde86ed2d01a3fa87440589e634c866) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A prefetch answered after a remote mutation cleared the page cache no longer puts the page from before the mutation back ([#208](https://github.com/ogygiajs/ogygia/issues/208)).

- [#253](https://github.com/ogygiajs/ogygia/pull/253) [`b60df97`](https://github.com/ogygiajs/ogygia/commit/b60df977471b64de3e40e1a99ff083057ff82da0) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An old prefetch no longer forgets a newer prefetch of the same page when its slot comes up after a cache clear, so a click on that page lifts the newer one instead of waiting behind every other guess ([#234](https://github.com/ogygiajs/ogygia/issues/234)).

- [#223](https://github.com/ogygiajs/ogygia/pull/223) [`ad8a29a`](https://github.com/ogygiajs/ogygia/commit/ad8a29a298815800489266abd331a84476e38f0f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `preload()` of a hole fetches it the way the hole does: a `keepFallback()` answer keeps the fallback instead of wiping it, a page or a redirect is refused, and a renewed capability is kept ([#212](https://github.com/ogygiajs/ogygia/issues/212)).

- [#370](https://github.com/ogygiajs/ogygia/pull/370) [`9272db9`](https://github.com/ogygiajs/ogygia/commit/9272db994d85da6bbb68e0220f7087db4ad4e4a2) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A profiler `mark()` made before the page's beacon loads now waits for it however late it comes, instead of being dropped after 10 s; the beacon takes the waiting marks as it loads ([#369](https://github.com/ogygiajs/ogygia/issues/369)).

- [#370](https://github.com/ogygiajs/ogygia/pull/370) [`9272db9`](https://github.com/ogygiajs/ogygia/commit/9272db994d85da6bbb68e0220f7087db4ad4e4a2) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A file the static host could not answer once (a 5xx, a timeout, a network blip) is weighed again by the next profiler report instead of being left out for the life of the process, and reports weighing a file at once share one fetch ([#362](https://github.com/ogygiajs/ogygia/issues/362)).

- [#170](https://github.com/ogygiajs/ogygia/pull/170) [`6a63ecf`](https://github.com/ogygiajs/ogygia/commit/6a63ecf2d7e281ca739121de0219b65c4c4d53a7) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The island prop-mutation warning (a dev aid) no longer ships in production builds: its guard is created only in dev, so the bundler drops it (about 0.4 KB brotli per island page).

- [#340](https://github.com/ogygiajs/ogygia/pull/340) [`24c6592`](https://github.com/ogygiajs/ogygia/commit/24c65929db2850cb4923309fce2a23316ff26b56) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region stylesheet whose download failed is asked for again by the next answer that carries it, which waits on that download only: the region no longer stays unstyled for the rest of the tab, nor waits 5 s on a sheet that never loads ([#274](https://github.com/ogygiajs/ogygia/issues/274)).

- [#340](https://github.com/ogygiajs/ogygia/pull/340) [`24c6592`](https://github.com/ogygiajs/ogygia/commit/24c65929db2850cb4923309fce2a23316ff26b56) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole kept across a navigation keeps its stylesheet: a region sheet stays in the head while a region on the new page still uses it, instead of going with the head merge because the new page's server head does not list it ([#275](https://github.com/ogygiajs/ogygia/issues/275)).

- [#305](https://github.com/ogygiajs/ogygia/pull/305) [`e605070`](https://github.com/ogygiajs/ogygia/commit/e6050700637374f5e62d8601c0402ce98be2ffa4) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A cached hole whose first request leaves while its render waits for a slot keeps its place in the render queue for the requests still waiting on it, instead of being rendered again from the back of the queue; a render every request left never takes a slot.

- [#328](https://github.com/ogygiajs/ogygia/pull/328) [`cc047cc`](https://github.com/ogygiajs/ogygia/commit/cc047ccbe9dffe6d2e0c8bc7375a90cf305300e4) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A cached region render is keyed by its region, props, session and page as separate fields, so two visitors whose props and session spell one string another way never share a render ([#312](https://github.com/ogygiajs/ogygia/issues/312)).

- [#218](https://github.com/ogygiajs/ogygia/pull/218) [`e6aed57`](https://github.com/ogygiajs/ogygia/commit/e6aed574326ab5b560e0a0c7c8a76576c9beea08) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Hole renders never run above the concurrency limit: a freed slot goes straight to the next waiter, and a render past its timeout gives its slot to the next hole, so renders stuck on a hung upstream never block the others ([#195](https://github.com/ogygiajs/ogygia/issues/195)).

- [#218](https://github.com/ogygiajs/ogygia/pull/218) [`e6aed57`](https://github.com/ogygiajs/ogygia/commit/e6aed574326ab5b560e0a0c7c8a76576c9beea08) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole answers within the render timeout, its wait for a render slot included, and the server logs when a render first outlives it ([#195](https://github.com/ogygiajs/ogygia/issues/195)).

- [#173](https://github.com/ogygiajs/ogygia/pull/173) [`e7c31c0`](https://github.com/ogygiajs/ogygia/commit/e7c31c0d32dae5a525c417b9d3936bc3775f5b10) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A live region and a woken deferred island now adopt their server HTML: they were thrown away and re-rendered on the client every time they hydrated.

- [#321](https://github.com/ogygiajs/ogygia/pull/321) [`17e009a`](https://github.com/ogygiajs/ogygia/commit/17e009ad985e6cda5ca371cd46e65f003c387471) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A request's owned work now stops at once when its answer is a HEAD or a page SvelteKit turns into a 304, instead of running until the visitor leaves ([#320](https://github.com/ogygiajs/ogygia/issues/320)).

- [#258](https://github.com/ogygiajs/ogygia/pull/258) [`734c4c5`](https://github.com/ogygiajs/ogygia/commit/734c4c53388327aa7deb2ddd3caa1c7ec93509ba) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A router page's CSS in dev is no longer lost after one failed read of the router CSS registry: the next render reads it again ([#249](https://github.com/ogygiajs/ogygia/issues/249)).

- [#265](https://github.com/ogygiajs/ogygia/pull/265) [`ee66652`](https://github.com/ogygiajs/ogygia/commit/ee66652b87dc8b1ef6617ef61e0ead2d80ebba1f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A link the browser keeps the page on screen for (a file download, a 204) works on every click again, not only the first: the router's hand-off of a navigation to the browser now ends it, so a later click on the link no longer joins it and gets swallowed ([#266](https://github.com/ogygiajs/ogygia/issues/266)).

- [#265](https://github.com/ogygiajs/ogygia/pull/265) [`ee66652`](https://github.com/ogygiajs/ogygia/commit/ee66652b87dc8b1ef6617ef61e0ead2d80ebba1f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Back from a page the router handed to the browser (a csr=true Kit page, a page that is not ogygia's) now loads the page before it: the router's history entry for the visit is replaced by the browser's document instead of reloaded, so the router page's entry no longer belongs to the new document ([#259](https://github.com/ogygiajs/ogygia/issues/259)).

- [#325](https://github.com/ogygiajs/ogygia/pull/325) [`4b63071`](https://github.com/ogygiajs/ogygia/commit/4b6307151e19db24e00721aa479ac967e9e4b539) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The `hashchange` the router fires for an app-managed fragment link has the address before the click as its `oldURL` ([#277](https://github.com/ogygiajs/ogygia/issues/277)).

- [#325](https://github.com/ogygiajs/ogygia/pull/325) [`4b63071`](https://github.com/ogygiajs/ogygia/commit/4b6307151e19db24e00721aa479ac967e9e4b539) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The router writes a history entry only when a page goes in: download and 204 clicks add none, and a download sent as HTML (`Content-Disposition: attachment`) is saved, not swapped into the page ([#297](https://github.com/ogygiajs/ogygia/issues/297)).

- [#325](https://github.com/ogygiajs/ogygia/pull/325) [`4b63071`](https://github.com/ogygiajs/ogygia/commit/4b6307151e19db24e00721aa479ac967e9e4b539) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The router keeps the app's own `history.state` on the entries it takes over (the one it starts on, an app's own `pushState` met on Back or Forward, one replaced in place): its id goes beside that state instead of over it ([#375](https://github.com/ogygiajs/ogygia/issues/375)).

- [#325](https://github.com/ogygiajs/ogygia/pull/325) [`4b63071`](https://github.com/ogygiajs/ogygia/commit/4b6307151e19db24e00721aa479ac967e9e4b539) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The router keeps one record of the visitor's history, and every page left keeps its scroll: Forward after Back lands where the page was left, not at the top ([#270](https://github.com/ogygiajs/ogygia/issues/270)).

- [#254](https://github.com/ogygiajs/ogygia/pull/254) [`346c692`](https://github.com/ogygiajs/ogygia/commit/346c6926d79a594596263791de6a811578f9f0e1) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The router's navigation code that fails to download is asked for again under a fresh URL: the next click, `invalidateAll`, `invalidate` or `preloadData` loads it, instead of links falling back to full page loads and refreshes failing until a reload, and a prefetch it fails for warms nothing instead of leaving an uncaught error ([#238](https://github.com/ogygiajs/ogygia/issues/238)).

- [#305](https://github.com/ogygiajs/ogygia/pull/305) [`e605070`](https://github.com/ogygiajs/ogygia/commit/e6050700637374f5e62d8601c0402ce98be2ffa4) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A navigation that was waiting on a prefetch when a remote mutation cleared the page cache fetches the page again instead of showing it as it was, a prefetch of a page a navigation is fetching joins that request, and a prefetch the clear ended gives its turn back without fetching.

- [#265](https://github.com/ogygiajs/ogygia/pull/265) [`ee66652`](https://github.com/ogygiajs/ogygia/commit/ee66652b87dc8b1ef6617ef61e0ead2d80ebba1f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A link component that clicks its inner `<a>` again after the visitor's click no longer turns the router's navigation into a full load when that second click never reaches the document (a click event that stays in its shadow root, or an anchor the swap took out of the page): it joins the navigation the first click started ([#263](https://github.com/ogygiajs/ogygia/issues/263)).

- [#329](https://github.com/ogygiajs/ogygia/pull/329) [`c781aeb`](https://github.com/ogygiajs/ogygia/commit/c781aeb6e06d6416a4c930dc02e7199fea3eaee0) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In dev, ogygia checks its own rules after each navigation and machine move (one mount per region, the address bar matches the router's history, nothing of a left page stays open, no failure leaves without a code) and after each response (a request's work ends with it, no shared work keeps a failure), and says a broken one with its code; a production build ships none of them ([#313](https://github.com/ogygiajs/ogygia/issues/313)).

- [#253](https://github.com/ogygiajs/ogygia/pull/253) [`b60df97`](https://github.com/ogygiajs/ogygia/commit/b60df977471b64de3e40e1a99ff083057ff82da0) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The hydration scheduler wakes at its earliest wait: a short wait for a region's viewport report set during a long hold no longer waits out the hold ([#236](https://github.com/ogygiajs/ogygia/issues/236)).

- [#300](https://github.com/ogygiajs/ogygia/pull/300) [`b10c054`](https://github.com/ogygiajs/ogygia/commit/b10c0546eed0e1948265ccea2dcdfa47b70e71ef) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Handing out hydrate turns costs the same per region however many are waiting: a page with 250 `load` regions spends about a third of the time scheduling them, 2,500 regions about a twentieth.

- [#299](https://github.com/ogygiajs/ogygia/pull/299) [`2a970fe`](https://github.com/ogygiajs/ogygia/commit/2a970fe34c02f9051aa67366451cf92595e43339) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Matching copied records in region props to the page seed takes time in line with the props: a list page whose region gets copies of its products renders its seed references up to 3.5x faster.

- [#380](https://github.com/ogygiajs/ogygia/pull/380) [`469d980`](https://github.com/ogygiajs/ogygia/commit/469d980bdd0b52bb6bb63575bb7f4f4624ec61e6) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A region's viewport snapshot is held by its lifetime with one cleanup instead of a scope of its own, so a hydrate turn costs about what it did before the scheduler moved onto scopes.

- [#216](https://github.com/ogygiajs/ogygia/pull/216) [`e788339`](https://github.com/ogygiajs/ogygia/commit/e7883395dfde86ed2d01a3fa87440589e634c866) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A soft refresh (invalidateAll) still in flight when the visitor navigates no longer merges the old page's head and data into the new one ([#202](https://github.com/ogygiajs/ogygia/issues/202)).

- [#324](https://github.com/ogygiajs/ogygia/pull/324) [`7b35e33`](https://github.com/ogygiajs/ogygia/commit/7b35e332fe548cf08cc9f0607496c81eda7dc519) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `invalidateAll` during a navigation refreshes the page on screen, not the page the navigation is still bringing, and a navigation that goes in ends a refresh still out ([#268](https://github.com/ogygiajs/ogygia/issues/268)).

- [#323](https://github.com/ogygiajs/ogygia/pull/323) [`7a53a56`](https://github.com/ogygiajs/ogygia/commit/7a53a56105714777cc3282552f52ddffc08e5414) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A publish's thaw notices go through an outbox handed to the request's `waitUntil` (the new `app.keepAlive`), so a serverless instance that freezes after the response no longer loses them and peers no longer keep stale pages until their TTL ([#286](https://github.com/ogygiajs/ogygia/issues/286)).

- [#321](https://github.com/ogygiajs/ogygia/pull/321) [`17e009a`](https://github.com/ogygiajs/ogygia/commit/17e009ad985e6cda5ca371cd46e65f003c387471) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A peer whose store fails to apply a thaw notice now answers an error, so the sender sends it again, instead of answering done and deduping the retry; `app.notify` rejects once every hook ran when one failed ([#287](https://github.com/ogygiajs/ogygia/issues/287)).

- [#384](https://github.com/ogygiajs/ogygia/pull/384) [`4da8fe4`](https://github.com/ogygiajs/ogygia/commit/4da8fe43af2706401bd54d9f46f87dc15e385960) Thanks [@PuruVJ](https://github.com/PuruVJ)! - In Safari an island file whose download failed is asked for again under a fresh URL, as in the other browsers, and its failure is reported as a failed load, not a failed hydration ([#383](https://github.com/ogygiajs/ogygia/issues/383)).

- [#254](https://github.com/ogygiajs/ogygia/pull/254) [`346c692`](https://github.com/ogygiajs/ogygia/commit/346c6926d79a594596263791de6a811578f9f0e1) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A transportable class whose module fails to download is asked for again: the next island that carries it loads it under a fresh URL and decodes it, instead of every later island decoding without the class until a reload ([#237](https://github.com/ogygiajs/ogygia/issues/237)).
- Updated dependencies [[`64431ac`](https://github.com/ogygiajs/ogygia/commit/64431aca593a1e642308ca5413803841c9846ca4), [`34fcfc8`](https://github.com/ogygiajs/ogygia/commit/34fcfc807ebc87dbcaeac073c78e66a302ae6461), [`c781aeb`](https://github.com/ogygiajs/ogygia/commit/c781aeb6e06d6416a4c930dc02e7199fea3eaee0), [`64431ac`](https://github.com/ogygiajs/ogygia/commit/64431aca593a1e642308ca5413803841c9846ca4), [`11c5f0d`](https://github.com/ogygiajs/ogygia/commit/11c5f0d0d67f5c9149ba4643d979e4bdbfd3d36a), [`64431ac`](https://github.com/ogygiajs/ogygia/commit/64431aca593a1e642308ca5413803841c9846ca4), [`64431ac`](https://github.com/ogygiajs/ogygia/commit/64431aca593a1e642308ca5413803841c9846ca4), [`b4113bf`](https://github.com/ogygiajs/ogygia/commit/b4113bf3233d2024442e8dd30bc78c0c35ac0f38), [`11c5f0d`](https://github.com/ogygiajs/ogygia/commit/11c5f0d0d67f5c9149ba4643d979e4bdbfd3d36a), [`64431ac`](https://github.com/ogygiajs/ogygia/commit/64431aca593a1e642308ca5413803841c9846ca4), [`0d22e3e`](https://github.com/ogygiajs/ogygia/commit/0d22e3e5c942f42880bfa5d91fcb6959d3a1aae2), [`7a53a56`](https://github.com/ogygiajs/ogygia/commit/7a53a56105714777cc3282552f52ddffc08e5414), [`9cd69de`](https://github.com/ogygiajs/ogygia/commit/9cd69de1358147259cfb79a62eac00359b03bd00), [`b4113bf`](https://github.com/ogygiajs/ogygia/commit/b4113bf3233d2024442e8dd30bc78c0c35ac0f38), [`7b35e33`](https://github.com/ogygiajs/ogygia/commit/7b35e332fe548cf08cc9f0607496c81eda7dc519), [`79aa5b3`](https://github.com/ogygiajs/ogygia/commit/79aa5b3d8070c393627255fb2b4c259788d9e545), [`64431ac`](https://github.com/ogygiajs/ogygia/commit/64431aca593a1e642308ca5413803841c9846ca4), [`64431ac`](https://github.com/ogygiajs/ogygia/commit/64431aca593a1e642308ca5413803841c9846ca4), [`64431ac`](https://github.com/ogygiajs/ogygia/commit/64431aca593a1e642308ca5413803841c9846ca4), [`64431ac`](https://github.com/ogygiajs/ogygia/commit/64431aca593a1e642308ca5413803841c9846ca4), [`64431ac`](https://github.com/ogygiajs/ogygia/commit/64431aca593a1e642308ca5413803841c9846ca4), [`64431ac`](https://github.com/ogygiajs/ogygia/commit/64431aca593a1e642308ca5413803841c9846ca4), [`64431ac`](https://github.com/ogygiajs/ogygia/commit/64431aca593a1e642308ca5413803841c9846ca4), [`64431ac`](https://github.com/ogygiajs/ogygia/commit/64431aca593a1e642308ca5413803841c9846ca4), [`64431ac`](https://github.com/ogygiajs/ogygia/commit/64431aca593a1e642308ca5413803841c9846ca4), [`64431ac`](https://github.com/ogygiajs/ogygia/commit/64431aca593a1e642308ca5413803841c9846ca4), [`11c5f0d`](https://github.com/ogygiajs/ogygia/commit/11c5f0d0d67f5c9149ba4643d979e4bdbfd3d36a), [`cc047cc`](https://github.com/ogygiajs/ogygia/commit/cc047ccbe9dffe6d2e0c8bc7375a90cf305300e4), [`64431ac`](https://github.com/ogygiajs/ogygia/commit/64431aca593a1e642308ca5413803841c9846ca4)]:
  - @ogygia/machine@0.13.0

## 0.12.3

### Patch Changes

- [#166](https://github.com/ogygiajs/ogygia/pull/166) [`a2eade9`](https://github.com/ogygiajs/ogygia/commit/a2eade9cebe01c844d8ba3106945acadf05b10a8) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A component a markdown page imports is styled on a csr=false page: its scoped CSS (and any style file it imports) now ships in the page's content stylesheet beside the page's own `<style>`.

## 0.12.2

### Patch Changes

- [#164](https://github.com/ogygiajs/ogygia/pull/164) [`2a4dc9c`](https://github.com/ogygiajs/ogygia/commit/2a4dc9c9d83adf14c56b1ae714a7044088b7b8ff) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `ogygia.extensions()` and `ogygia.preprocess()` from `ogygia/vite` are callable again and do nothing (`['.svelte']` and `[]`), so a svelte config written for 0.8 loads; the markdown ones come from `@ogygia/content/vite`.

## 0.12.1

### Patch Changes

- [#162](https://github.com/ogygiajs/ogygia/pull/162) [`0f2f6d6`](https://github.com/ogygiajs/ogygia/commit/0f2f6d679562cfc1774c645a8a31a06e17070b76) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A `render: 'deferred'` hole timed with `wake` builds again: `wake` times it as `fetch` does, and the build warns with the `fetch` to write.

## 0.12.0

### Minor Changes

- [#157](https://github.com/ogygiajs/ogygia/pull/157) [`a217b91`](https://github.com/ogygiajs/ogygia/commit/a217b91317cd1958a40c74a6009d2ce0c64226ba) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island loaded without a `src` (a region the browser renders, a held or live region from a remote function or a stream, a hole rebuilt after a failed hydration, a portable snippet with no island graph) loads its content-hashed file: the build writes its locations into one content-hashed map, which the runtime's script names and the first such load reads.

- [#157](https://github.com/ogygiajs/ogygia/pull/157) [`a217b91`](https://github.com/ogygiajs/ogygia/commit/a217b91317cd1958a40c74a6009d2ce0c64226ba) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A client-side navigation into a page of another build (a deploy since the page was loaded) loads that page as a document instead of swapping it into the running runtime, so two builds' islands, runtimes and Svelte never meet on one page.

- [#157](https://github.com/ogygiajs/ogygia/pull/157) [`a217b91`](https://github.com/ogygiajs/ogygia/commit/a217b91317cd1958a40c74a6009d2ce0c64226ba) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Every file a build writes under `<appDir>/immutable/` is now named by its content, so a host's year-long rule for that directory can never serve another build's code: the stable-name files (`og-region.<id>.js`, `og-runtime.<id>.js`), whose content changed every build, are gone. An island's `entry` is now a name, not a file. The one file at a fixed name is `<appDir>/ogygia.json`, beside Kit's `version.json`: the current build's locations, which a page that outlived its build reads to wake its islands on the current code. Serve it as you serve `version.json` (revalidated); a federated app also needs the same `Access-Control-Allow-Origin` on it as on its `immutable/` files. A page cached from before content hashing, which loaded the runtime by its stable name, no longer recovers.

### Patch Changes

- [#151](https://github.com/ogygiajs/ogygia/pull/151) [`64f6046`](https://github.com/ogygiajs/ogygia/commit/64f6046512f0cea076b2094d16ed75d4e1c726d3) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A client-side navigation no longer removes nodes the page's own code put in `<body>` (a popover portal's anchor, a toast host), so a popover in an island the navigation keeps still opens afterwards; only the server's body children and attributes are replaced.

- [`75a5cdd`](https://github.com/ogygiajs/ogygia/commit/75a5cdd66de1b96f45585119b03f2ba4fc7a03ec) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `handle({ secret })` signs region capabilities with a secret the app passes (e.g. from `$env/static/private`), for a server that never sees `OGYGIA_SECRET` at runtime; it signs exactly as the same `OGYGIA_SECRET` does, and every copy of ogygia in the process uses it.

## 0.11.5

### Patch Changes

- [#144](https://github.com/ogygiajs/ogygia/pull/144) [`cdd2ec0`](https://github.com/ogygiajs/ogygia/commit/cdd2ec03fe5c1fa0f947c6d8667de21724abaf38) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An app with no deferred, live or lake region no longer ships the region element's fetch, apply and morph code.

- [#144](https://github.com/ogygiajs/ogygia/pull/144) [`cdd2ec0`](https://github.com/ogygiajs/ogygia/commit/cdd2ec03fe5c1fa0f947c6d8667de21724abaf38) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An island page no longer downloads runtime code for features its app does not use.

- [#144](https://github.com/ogygiajs/ogygia/pull/144) [`cdd2ec0`](https://github.com/ogygiajs/ogygia/commit/cdd2ec03fe5c1fa0f947c6d8667de21724abaf38) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A `+page.md` route counts as a page like `+page.svelte`, so a csr=false markdown page no longer makes every island page ship extra Svelte and runtime code.

- [#144](https://github.com/ogygiajs/ogygia/pull/144) [`cdd2ec0`](https://github.com/ogygiajs/ogygia/commit/cdd2ec03fe5c1fa0f947c6d8667de21724abaf38) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An app whose islands never read their page no longer ships the page seed runtime or the MPA navigation handle.

## 0.11.4

### Patch Changes

- [#130](https://github.com/ogygiajs/ogygia/pull/130) [`fede66a`](https://github.com/ogygiajs/ogygia/commit/fede66ae685497399a257cb2a498516364e8064b) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The hook types type-check on SvelteKit 3 too: `Handle` is the library's own (Kit 3 moved Kit's to `@sveltejs/kit/hooks`), so a Kit 3 app no longer sees an untyped `handle` from ogygia, devtools or postrender.

## 0.11.3

### Patch Changes

- [#118](https://github.com/ogygiajs/ogygia/pull/118) [`acce10a`](https://github.com/ogygiajs/ogygia/commit/acce10a8eeebae3abc5289de577a302666bec8a5) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A web component around a hole is restored like one around an island, so its own runtime no longer adopts it and moves the hole it holds.

## 0.11.2

### Patch Changes

- [#107](https://github.com/ogygiajs/ogygia/pull/107) [`a83fe25`](https://github.com/ogygiajs/ogygia/commit/a83fe2574bab6e098d292e4486fc5dea9e32bca5) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The drop-in `setContext` now reaches islands inside a lake on a csr=true page; a csr=true page with no island ogygia wakes still ships no context.

## 0.11.1

### Patch Changes

- [#95](https://github.com/ogygiajs/ogygia/pull/95) [`0eced1d`](https://github.com/ogygiajs/ogygia/commit/0eced1d4dc1bd1e5c3507bea40d6aab308099c2a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The "uses ogygia marks, but its package declares no ogygia.files" warning fires only for a real marked import, not for a dependency whose comments, strings or error messages merely mention `with { wake }` (the plugin packages tripped it).

## 0.11.0

### Patch Changes

- [#83](https://github.com/ogygiajs/ogygia/pull/83) [`e229a9a`](https://github.com/ogygiajs/ogygia/commit/e229a9a326d2f7f8cd429ed8841c10d96763b57f) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Remote deferred holes now share local holes' lifetime and renewal: they were signed for a fixed 5 minutes and answered 410 after, so a stored or cached page older than that showed dead remote regions. Plugins sign with core's rule through `app.capability`.

## 0.0.0

Initialize package.
