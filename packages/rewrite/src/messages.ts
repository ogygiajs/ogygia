import {
	define_messages,
	dev_or_prerender,
	prose,
	type MessagesOf
} from '@ogygia/core/internal/messages';
import { BROWSER, DEV } from 'esm-env';
import { OG_HEAD } from '@ogygia/core/internal/instruments';

/** The errors: `throw new OgygiaError(code, args)`. */
export const REWRITE_ERRORS = {
	rewrite_plugin_missing: {
		text: (): string => prose`
			a rewrite() handle runs, but rewrite() is not in vite.config: list it beside ogygia() in
			\`plugins\`.
		`,
		details: (): string => prose`
			A rewrite from \`@ogygia/rewrite\` is a Kit handle, and the rewrite plugin is what runs it:
			it marks the HTML before your render and puts back what the render moved before anything
			hydrates. Without the plugin your render would never run, so every request fails instead.

			List \`rewrite()\` (from \`@ogygia/rewrite/vite\`) beside \`ogygia()\` in the \`plugins\` of
			vite.config. It takes no options.
		`
	},
	rewrite_after_ogygia: {
		text: (): string => prose`
			a rewrite() handle runs after ogygia.handle(): put it before ogygia.handle() in
			sequence().
		`,
		details: (): string => prose`
			ogygia reads the request's rewrites when its own handle starts, so a rewrite placed after
			it would never run on this response. Rewrites run in the order they are listed, all before
			ogygia:

			\`sequence(first, second, ogygia.handle())\`
		`
	},
	rewrite_page_failed: {
		text: (a: { kind: string; error: string }): string =>
			`the page rewrite failed on a ${a.kind}: ${a.error}`,
		details: (): string => prose`
			The \`page\` function given to \`rewrite()\` threw, or dropped ogygia's \`og-h\` marks from a
			host ogygia restores. In production that document or answer goes out as ogygia rendered it,
			and this is said once for it; in dev it is thrown, so a broken rewrite shows at once.

			Make the function catch what its renderer throws, and carry every \`og-*\` attribute and
			comment along wherever it moves a node.
		`
	},
	restorer_unloaded: {
		text: (): string => prose`
			the page's restorer did not load: region answers a rewrite reshaped stay as the server
			rendered them.
		`,
		details: (): string => prose`
			A page whose document carries no restorer (nothing on it was restored) loads the rewrite
			plugin's copy as a chunk of its own, for the region answers it fetches later: a hole, a lake,
			a router swap. That chunk failed to download, so an answer the rewrite reshaped goes in as it
			came, and its web components may hydrate over the wrong markup. The error follows.

			It is a network failure the page cannot repair: a reload loads the chunk again.
		`
	},
	restore_markup_broken: {
		text: (a: { diff: string }): string => `the rewrite broke hydration markup: ${a.diff}`,
		details: (): string => prose`
			A rewrite changed a restored region's markup so that its hydration markers no longer match.
			\`diff\` names the first difference. (The restore runs as a self-contained script, so it
			prints this code's link itself.)
		`
	}
};

/** The warnings: `warn(code, args, ...rest)`. */
export const REWRITE_WARNINGS = {
	rewrite_element_failed: {
		text: (a: { name: string; error: string }): string =>
			`the rewrite could not render <${a.name}>: ${a.error}. It went out as ogygia rendered it.`,
		details: (): string => prose`
			Your \`render\` threw, returned the wrong number of results, or returned something that is
			not HTML closing everything it opens. ogygia called it again for each element alone; this
			one still failed, so it went out as ogygia rendered it and renders in the browser. The rest
			of the page is not affected. Said once per response and element name, in every build.

			Or a \`match\`, \`hold\` or \`holdContent\` test threw on an element: the matched element it
			was asked about (with what is inside it) goes out as ogygia rendered it, and the error says
			which test threw on which element.

			Or the html does not close the way the browser closes it: an open element keeps the end tag
			from closing (the error names it, as in \`an open <p> keeps </x-card> from closing it\`; close
			that element first), or markup at or before it is one the browser may build differently
			from ogygia's reading (a \`</b>\` for a \`<b>\` the browser opened again after \`</p>\`, a
			\`</b>\` that carries an element out past a \`<div>\`, an \`<a>\` inside an \`<a>\`, a
			\`<table>\` inside a table, CDATA with a \`<\` inside a \`foreignObject\`, an end tag only a
			\`<search>\` keeps from closing, a \`<selectedcontent>\`). From that point on ogygia does not
			guess where an element, an svg, a math element or a \`<style>\` ends: it leaves each matched
			element after it as ogygia rendered it, and the error names the construct and quotes the
			markup just before it. Write that markup as plain nesting (close the \`<b>\` before the
			\`</p>\`).

			Make \`render\` return one result per element it was given, in order, each one HTML that
			closes what it opens, and make each test return a boolean for any name.
		`
	},
	rewrite_marks_lost: {
		text: (a: { name: string }): string =>
			`the rewrite's render of <${a.name}> dropped ogygia's marks; it went out as ogygia rendered it.`,
		details: (): string => prose`
			ogygia marks each custom element it will restore (\`og-h\`) before your render, and puts
			Svelte's markup back in the browser before anything hydrates. This render dropped the mark
			(a serializer that keeps only known attributes, a sanitizer), which leaves nothing to
			restore by: Svelte would hydrate the render's markup, mismatch and mount the region again.
			So the element went out as ogygia rendered it. Said once per response and element name.

			Carry every \`og-*\` attribute and comment along wherever the render moves a node.
		`
	},
	rewrite_held_lost: {
		text: (a: { name: string; error: string }): string =>
			`the rewrite's render of <${a.name}> lost an element it holds: ${a.error}. It went out as ogygia rendered it.`,
		details: (): string => prose`
			A rewrite with \`hold\` swaps each held element inside a matched one for a mark,
			\`<og-held og-i="N"></og-held>\`, before \`render\`, and puts the element back where the
			render left the mark. With \`holdContent\`, the holding element keeps an \`og-hc="N"\`
			attribute and one such mark as its only child, and its children go back into it. This
			render dropped a mark, wrote one twice, or wrote one ogygia did not make; or it dropped or
			repeated the holding element (the one with \`og-hc\`), or closed it on itself
			(\`<x-panel og-hc="0"/>\`), so held markup would be lost or doubled. Or the element holds
			an \`og-hc\` ogygia did not make: one the render wrote, or one already in the page's own
			markup. The element went out as ogygia rendered it, and renders in the browser. Said once
			per response and element name, in every build.

			Keep each mark exactly once in the render's output (move it where the element belongs, a
			slot for one), and leave its \`og-i\` as it is. Keep each holding element exactly once,
			with its \`og-hc\` and an end tag. \`og-hc\` is ogygia's: neither the page nor the render
			may write one.
		`
	},
	rewrite_held_unclosed: {
		text: (a: { name: string; error: string }): string =>
			`<${a.name}> holds an element that never closes: ${a.error}. It went out as ogygia rendered it.`,
		details: (): string => prose`
			A rewrite with \`hold\` or \`holdContent\` takes each held element out of a matched one, up
			to that element's own end tag, so \`render\` never sees it. This held element has none
			before the matched element ends: an end tag the page left out (\`<p>a<p>b\`, where the
			browser closes the first \`<p>\` at the second), or a tag closed on itself in HTML
			(\`<x-panel/>\`, which the browser keeps open). What it holds has no end to cut at, so the
			matched element is not rendered: it went out as ogygia rendered it, and renders in the
			browser. Said once per response and element name, in every build.

			Write the end tag of every element a rewrite holds (\`<x-panel></x-panel>\`).
		`
	},
	rewrite_host_unplanned: {
		text: (a: { name: string; error: string }): string =>
			`<${a.name}> gets no plan, so ogygia will not restore it: ${a.error}.`,
		details: (): string => prose`
			A transform reshapes each custom element it renders, and ogygia puts back the children and
			attributes Svelte rendered, in the browser, by a plan it writes beside the element. Where the
			browser may build an element's children apart from how the markup reads (content it moves
			out of a table, a formatting element it opens again, an end tag that closes nothing), the
			plan could put back what the browser never kept, so the element gets none. It stays as the
			transform rendered it, and Svelte's hydration of it may not match. Said once per response and
			element name, in every build.

			Write markup the browser builds as it reads: close each element with its own end tag, and
			keep content out of a table except in its cells and caption.
		`
	},
	rewrite_element_split: {
		text: (a: { name: string }): string =>
			`<${a.name}> did not close before its chunk of the page ended; it went out unrendered.`,
		details: (): string => prose`
			The page streams, and a matched element started in one chunk and ends in a later one (an
			\`{#await}\` inside it). Rendering it would mean holding the chunk until it closes, so it
			goes out as ogygia rendered it and renders in the browser. Said in dev, once per response.

			Keep streamed blocks out of matched elements, or put the element inside the streamed block.
		`
	},
	rule_rewrite_after_cancel: {
		text: (a: { detail: string }): string =>
			`rule broken, a cancelled request's rewrite stops: ${a.detail}`,
		details: (): string => prose`
			Dev and e2e only (a rule ogygia checks on itself). Once the request is cancelled (the
			visitor left, the connection closed), its rewrites stop: no render is called, no result is
			written into the page, and no failure is said, since nobody receives the page. One went on:
			that is a bug in ogygia, please report it.
		`
	},
	rule_rewrite_outside_unplaced: {
		text: (a: { text: string }): string =>
			`rule broken, what goes outside templates has an element it is for and is written: ${a.text}`,
		details: (): string => prose`
			Dev and e2e only (a rule ogygia checks on itself). A sheet, the stand-in style or the
			first-load mark is written before the element that needs it, or right after the template
			around that element closes. One came with no such element, or was put at a point the chunk
			never writes (inside a rewritten element), so it was not written: that is a bug in ogygia,
			please report it.
		`
	},
	restore_late: {
		text: (a: { host: string }): string =>
			`<${a.host}> was upgraded before the restore reached it; its own root is kept and the server's copy of its render dropped.`,
		details: (): string => prose`
			A custom element ogygia restores (an \`og-h\` host) already had a shadow root when the
			restore reached it: a component runtime upgraded it first. The restore keeps the root the
			component made, puts its light DOM back into Svelte's form (its children, its attributes)
			and drops the server's rendered copy, which would otherwise show a second time through the
			slot. Until the component renders, that part of the page is empty.

			Load the component runtime after ogygia's restore (it is inlined after the elements it
			restores), or let it hydrate a declarative root instead of attaching its own in the
			constructor. Said once per page and element name.
		`
	},
	restore_host_invalid: {
		text: (a: { host: string }): string =>
			`<${a.host}> is marked for a restore but cannot have a shadow root; it is left as served.`,
		details: (): string => prose`
			The restore attaches a shadow root to each element ogygia marked (\`og-h\`). This one
			cannot have one: its name is not a valid custom element name in this browser, or it is a
			built-in element that never takes a root (markup a sanitizer let through can carry the
			mark). It keeps the server's markup with ogygia's marks taken off, and every other host is
			still restored.

			Give the element a valid custom element name, or keep \`og-*\` attributes out of markup you
			did not render through ogygia. Said once per page and element name.
		`
	},
	restore_sheet_missing: {
		text: (a: { host: string; key: string }): string =>
			`<${a.host}> names the shadow sheet "${a.key}" in og-shadow, but the page carries no sheet with that key; its shadow root goes without it.`,
		details: (): string => prose`
			A render of a host's plan names the sheets for its shadow root in \`og-shadow="key …"\`.
			The restorer finds each one by its key in the page (or in the answer that brought the
			host): a \`<template ${OG_HEAD}="key">\` (a \`'shadow'\` sheet) or a
			\`<style ${OG_HEAD}="key">\` (a \`'page'\` sheet, which the document applies too). A key with
			neither gives the root nothing, so the component paints without that sheet until its own
			runtime styles it.

			Return the sheet in the result's \`sheets\` for every key the render names, or stop naming
			the key. Said once per page and key.
		`
	},
	restore_handoff_unknown: {
		text: (a: { host: string; value: string }): string =>
			`<${a.host}> has og-handoff="${a.value}", which is neither adopt nor replace; its component keeps the server's tree (adopt).`,
		details: (): string => prose`
			A render's plan may say how a host's restored shadow root is handed to its component with
			\`og-handoff\`: \`adopt\` (the default) keeps the server's tree for the component to hydrate
			or keep; \`replace\` removes it the first time the component writes into the root. This
			host's value is neither, so the restorer treats it as \`adopt\`. If the component renders
			beside the tree, the server's copy shows twice.

			Write \`og-handoff="adopt"\` or \`og-handoff="replace"\`, or leave it out (a bare or empty
			\`og-handoff\` is unknown too). Said once per page, element name and value.
		`
	}
};

type Own = MessagesOf<typeof REWRITE_ERRORS, typeof REWRITE_WARNINGS>;
const own: Own = /* @__PURE__ */ define_messages(
	DEV || !BROWSER ? REWRITE_ERRORS : null,
	DEV || !BROWSER ? REWRITE_WARNINGS : null,
	dev_or_prerender
);
/** `throw new OgygiaError(code, args)`; `warn(code, args, ...rest)` logs; `line(code, args)` is the
 *  line as a string. Wording and link in dev and while prerendering, the link alone otherwise. */
export const OgygiaError: Own['OgygiaError'] = own.OgygiaError;
export const warn: Own['warn'] = own.warn;
export const line: Own['line'] = own.line;
