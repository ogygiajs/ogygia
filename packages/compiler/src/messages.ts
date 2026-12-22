import { define_messages, prose, type MessagesOf } from '@ogygia/core/contract';

const BUG = 'An ogygia bug: please report it with the file that shows it.';

/** The errors: `throw new OgygiaError(code, args)`. */
export const BUILD_ERRORS = {
	macro_store_misuse: {
		text: (a: { file: string; line: number; problem: string }): string => prose`
			${a.file}:${a.line} — ${a.problem}. import.meta.og.store is legal in exactly one shape: a
			direct call wrapping a store factory — import.meta.og.store((seed) => ({ subscribe, … })).
			It registers the factory under a build tag so islands rebuild the store THROUGH it (custom
			methods survive); the factory's first parameter is the seed value.
		`,
		details: (): string => prose`
			\`import.meta.og.store\` is a compile-time mark, not a value: it only works as a direct
			call around a store factory, \`import.meta.og.store((seed) => writable(seed))\`. The
			build registers that factory so an island rebuilds the store through it, custom methods
			and all.

			\`problem\` names what was written instead (no argument, two arguments, a bare
			reference). Wrap the factory itself in one call.
		`
	},
	macro_dollar_misuse: {
		text: (a: { file: string; line: number; problem: string }): string => prose`
			${a.file}:${a.line} — ${a.problem}. import.meta.og.$ is legal in exactly one shape: a
			direct call wrapping an inline function — import.meta.og.$((args) => { … }). It hoists
			that function so its VALUE can cross an island boundary as a handle.
		`,
		details: (): string => prose`
			\`import.meta.og.$\` hoists a function into its own module so a handle to it can cross an
			island boundary. The build has to see the function itself, so the mark only works as a
			direct call around an inline function: \`import.meta.og.$((args) => ...)\`.

			\`problem\` names what was written instead. Pass the function inline, as the one argument.
		`
	},
	macro_wire_misuse: {
		text: (a: { file: string; line: number; problem: string }): string => prose`
			${a.file}:${a.line} — ${a.problem}. import.meta.og.wire is legal in exactly one position:
			\`static wire = import.meta.og.wire({ encode, decode })\` inside a class body. The macro
			consumes that member and mints the symbol key; the construct is not a value.
		`,
		details: (): string => prose`
			\`import.meta.og.wire\` makes a class transportable across an island boundary. The build
			replaces the member that holds it, so it only works in one place: a static member of a
			class, \`static wire = import.meta.og.wire(codec)\`, where the codec has \`encode\` and
			\`decode\`.

			\`problem\` names what was written instead. Move the call into that member.
		`
	},
	wire_class_anonymous: {
		text: (a: { file: string; line: number }): string => prose`
			${a.file}:${a.line} — an anonymous \`export default class\` has a wire codec. Give the
			class a name (\`export default class Cart\`) so the build can register it.
		`,
		details: (): string => prose`
			A class with a wire codec is registered while its module compiles: the build appends a
			call that hands the class to ogygia, tagged by its module and export name. An anonymous
			\`export default class { … }\` has no binding that call can name, so its instances could
			not cross into an island. Name the class; the export stays the default one.
		`
	},
	macro_source_misuse: {
		text: (a: { file: string; line: number; problem: string }): string => prose`
			${a.file}:${a.line} — ${a.problem}. import.meta.og.source is legal in exactly one
			position: \`export const <name> = import.meta.og.source(fn)\` (optionally
			\`(fn, { key })\`) at module top level. The compiler stamps the source id from that
			export's identity.
		`,
		details: (): string => prose`
			\`import.meta.og.source\` declares a data source. Its id is the file and export name it is
			declared under, so the build only accepts it as the initializer of a top-level
			\`export const\`: \`export const loadThing = import.meta.og.source(fn)\`.

			\`problem\` names what was written instead. Declare the source as its own exported
			constant.
		`
	},
	macro_outside_app: {
		text: (a: { file: string; macro: string }): string =>
			`${a.file} — import.meta.og.${a.macro}() is used in an installed package that does not declare this file in "ogygia.files".`,
		details: (): string => prose`
			The \`import.meta.og.*\` macros (\`bake\` runs code at build time) work in the app's own
			source, and in the files a package lists under \`"ogygia.files"\` in its package.json.
			An installed file outside that list that uses one fails the build, and nothing in it
			runs. If the package is meant to ship ogygia code, add the file (or a glob for it) to
			that package's \`"ogygia.files"\`; otherwise it should not use the macro.
		`
	},
	macro_needs_plugin: {
		text: (a: { file: string; macro: string; package: string; plugin: string }): string =>
			`${a.file} — import.meta.og.${a.macro}() needs the \`${a.plugin}\` plugin from \`${a.package}\`, listed beside ogygia().`,
		details: (): string => prose`
			This \`import.meta.og.*\` macro is compiled by a plugin, and that plugin is not in the
			app's Vite plugins. Without it the call would reach the browser or the server as is, and
			fail there. Install the package and list its plugin beside \`ogygia()\` in vite.config
			\`plugins\` (before \`sveltekit()\`).
		`
	},
	macro_in_markup: {
		text: (a: { file: string; macro: string; place: string; plugin: string }): string =>
			`${a.file} — import.meta.og.${a.macro}() sits in ${a.place}, where \`${a.plugin}\` does not compile it: it would reach the page as is and fail there.`,
		details: (): string => prose`
			A plugin's \`import.meta.og.*\` macro is compiled where the module's code is: a JS or TS
			module, and the \`<script>\` of a \`.svelte\` component (\`image()\` compiles a markdown
			page's \`<script>\` too). A call in a template expression (\`{…}\` in markup or in a
			markdown page's prose), or in a markdown page's \`<script>\` for a macro that does not
			compile there, is not rewritten. Call the macro in the component's \`<script>\` (or in a
			\`.ts\` module it imports) and use its value in the markup. A call written as text (a code
			span, fenced code, plain prose) is no call and needs no change.
		`
	},

	kit_config_not_literal: {
		text: (a: { file: string; key: string }): string =>
			`${a.file}: \`config.${a.key}\` must be a literal (true, false, a number, a string, null, or an object or array of those) — ogygia reads it at build time.`,
		details: (): string => prose`
			ogygia reads some keys of a route's \`export const config\` while it builds, from the
			source. This one is an expression (a variable, a call, a spread), which only has a value
			when the app runs. Write the value itself: \`true\`, \`false\`, a number, a string,
			\`null\`, or an object or array written out of those.
		`
	},
	island_graph_late: {
		text: (a: { modules: string }): string => prose`
			An island reaches ${a.modules} only through an import ogygia could not read before the
			build loaded it, so whether it reads the island's \`$app/*\` or Kit's hung on load order.
		`,
		details: (): string => prose`
			Before a client build loads any module, ogygia follows each island's imports so that every
			module an island reaches reads the island's \`$app/*\`, whichever page or island the
			bundler meets first. It reads the imports a module spells out: static imports and
			\`import()\` of a literal string, in \`.svelte\`, \`.js\`, \`.ts\`, \`.jsx\`, \`.tsx\`
			and their \`.mjs\`/\`.cjs\`/\`.mts\`/\`.cts\` forms. An \`import()\` of a computed
			string, an \`import.meta.glob\`, an import a plugin writes, and any import made by a file
			of another kind (a markdown page or other source a plugin compiles) is only seen when the
			bundler loads it, and here that came after the module was already built as page code. A
			module such a late one imports was then resolved as page code too: when island code reaches
			one that bound Kit's own \`$app/*\`, at any depth, it is named here as well.

			Import the module with a static import (or a literal \`import()\`) from an island-side
			file of a kind listed above, so the build sees it up front. This check runs in builds made
			with \`OGYGIA_RULES=1\`.
		`
	},
	island_marks_missed: {
		text: (a: { features: string; modules: string }): string => prose`
			Island code in ${a.modules} needs the runtime's ${a.features}, but the build left it out:
			ogygia could not see that code when it picked the runtime's features.
		`,
		details: (): string => prose`
			Before a client build, ogygia follows each island's imports to pick what the runtime
			carries: \`head\` when island code may render \`<svelte:head>\`, \`page\` when it reads
			Kit's page (\`$app/state\`, \`$app/stores\`, \`$app/navigation\`). At the build's end it
			checks that pick against every module island code reached in the bundler's finished graph.
			Here island code reached one the walk never saw, and the runtime would have run without the
			code for it: a head written twice, or an island reading an empty page.

			The walk reads the imports a module spells out. An import a preprocessor, a plugin or a
			macro writes is seen only by the bundler. Import the module with a static import (or a
			literal \`import()\`) from an island-side file, so the build sees it up front. If the
			module is imported that way already, ${BUG}
		`
	},
	island_graph_unmatched: {
		text: (a: { count: number }): string => prose`
			The bundler's module graph holds none of the ${a.count} modules ogygia marked as island
			code, so the island_graph_late check had nothing to start from.
		`,
		details: (): string => prose`
			At the end of a client build made with \`OGYGIA_RULES=1\`, ogygia walks the bundler's
			finished module graph from every module it marked as island code, to find a module that
			bound Kit's own \`$app/*\` where an island reads its shim. Here the graph knew none of those
			modules by the ids ogygia has for them, so the walk would check nothing and pass.

			${BUG}
		`
	},
	island_import_unresolved: {
		text: (a: { specifier: string; host: string }): string => prose`
			cannot resolve '${a.specifier}' imported by the generated island module for ${a.host}.
			That island was marked on a package import, so the specifier must resolve from the host
			file: check the package is installed and its "exports" map exposes this subpath (with a
			"svelte" condition for .svelte components).
		`,
		details: (): string => prose`
			An island was marked on an import from a package, and the module ogygia generates for it
			imports that same specifier. It does not resolve from the file that marked it.

			Check the package is installed in the app, and that its \`exports\` map lists this
			subpath, with a \`svelte\` condition for a \`.svelte\` component.
		`
	},
	call_arg_not_literal: {
		text: (a: { call: string; got: string }): string =>
			`${a.call}: the first argument must be a static string literal, got '${a.got}…'`,
		details: (): string => prose`
			The build reads this call's first argument from the source, so it has to be a plain
			string, written out. \`got\` is what was written instead (a variable, a call). Put the
			string itself there.
		`
	},
	call_arg_interpolated: {
		text: (a: { call: string }): string => prose`
			${a.call}: the first argument must be a static string literal — a template literal with
			\${…} interpolation is a runtime value the build cannot resolve.
		`,
		details: (): string => prose`
			The build reads this call's first argument from the source. A template literal with a
			value inside it only has its text when the app runs. Write one plain string.
		`
	},
	call_arg_in_expression: {
		text: (a: { call: string; near: string }): string => prose`
			${a.call}: the first argument must be a static string literal, but it is part of a larger
			expression (near '${a.near}…'). Use one plain string.
		`,
		details: (): string => prose`
			The build reads this call's first argument from the source. Here the string is joined
			with something else (\`'./' + dir\`, a \`.concat()\` call), which only has its value when
			the app runs. Write the whole string out.
		`
	},

	import_key_invalid: {
		text: (a: { role: string; got: string }): string =>
			`importKeys.${a.role} must be a non-empty JS identifier (got ${a.got}).`,
		details: (): string => prose`
			\`importKeys\` renames the import attributes ogygia reads (\`wake\`, \`fetch\`,
			\`render\`, \`preset\`, \`region\`). Each name is written as a key inside \`with\`, so it
			has to be a JavaScript identifier.
		`
	},
	import_keys_not_distinct: {
		text: (): string =>
			'importKeys.wake, importKeys.fetch, importKeys.render, importKeys.preset, and importKeys.region must be distinct.',
		details: (): string => prose`
			Two of the attribute names in \`importKeys\` are the same, so the build could not tell
			which one an import means. Give each its own name.
		`
	},
	region_value_not_raw: {
		text: (a: { host: string; key: string }): string => prose`
			${a.host}: \`${a.key}\` only takes the value 'raw' (a held region with no baked
			schedule). To bake a schedule use a \`wake:\` mark, or set it at the \`region()\` call.
		`,
		details: (): string => prose`
			The \`region\` import attribute marks a held region and has one value, \`'raw'\`. It
			carries no schedule. To give the region one, mark the import with \`wake\` instead, or
			pass \`wake\` where it is placed: \`region(C, props, opts)\`.
		`
	},
	wake_strategy_unknown: {
		text: (a: { host: string; key: string; value: string }): string =>
			`${a.host}: unknown \`${a.key}\` strategy '${a.value}'. Use 'load' | 'idle' | 'visible' | 'interaction' | a media query.`,
		details: (): string => prose`
			A \`wake\` mark says when an island's JavaScript runs. It takes \`'load'\`, \`'idle'\`,
			\`'visible'\`, \`'interaction'\` or a media query such as \`'(min-width: 800px)'\`.
		`
	},
	generated_module_relative_import: {
		text: (a: { host: string; specifier: string }): string => prose`
			${a.host}: cannot resolve the relative import '${a.specifier}' from a generated module —
			it has no directory. Its real origin must be threaded (HostCtx.originOf); this is an
			ogygia bug, please report it.
		`,
		details: (): string => BUG
	},
	region_import_invalid: {
		text: (a: { host: string; names: string; problem: string }): string =>
			`${a.host}: import { ${a.names} } — ${a.problem}`,
		details: (): string => prose`
			A marked import (one with \`wake\`, \`render\`, \`fetch\`, \`preset\` or \`region\` in
			its \`with\` clause) is written in a way the build cannot turn into a region. \`problem\`
			says what is wrong and what to write.
		`
	},
	region_attribute_unknown: {
		text: (a: { host: string; names: string; key: string; known: string }): string =>
			`${a.host}: import ${a.names} — \`${a.key}\` is not an attribute ogygia has. A component import takes ${a.known}.`,
		details: (): string => prose`
			An import of a \`.svelte\` component carries an attribute in its \`with\` clause that
			ogygia does not read: a misspelling (\`wkae\`), a retired key (\`partial\`), or an option
			that belongs in a preset (\`margin\`, \`maxAge\`). It is refused rather than ignored, so the
			import never silently stays a plain component.

			The message lists the keys a component import takes, by this app's own names when
			\`ogygia({ importKeys })\` renames them. Options like \`margin\` go in
			\`ogygia({ presets })\`, named with \`preset\`. Attributes on any other import
			(\`with { type: 'json' }\`) are not ogygia's and are left alone.
		`
	},
	region_import_namespace: {
		text: (a: { host: string; line: number; name: string; spec: string }): string => prose`
			${a.host}:${a.line} — \`import * as ${a.name} from '${a.spec}'\` carries a region mark. A
			namespace is not a component. Name the components you place:
			\`import { Card } from '${a.spec}' with { … }\`.
		`,
		details: (): string => prose`
			A region mark (\`wake\`, \`render\`, \`fetch\`, \`preset\` or \`region\` in the \`with\`
			clause) makes every name the import binds a region. A namespace import binds an object of
			exports, not a component, so it cannot be one. Import each component by name instead.
		`
	},
	region_import_bare: {
		text: (a: { host: string; line: number; spec: string }): string => prose`
			${a.host}:${a.line} — \`import '${a.spec}'\` carries a region mark but binds no name, so
			there is nothing to make a region. Bind the component:
			\`import Card from '${a.spec}' with { … }\`, or drop the \`with\` clause.
		`,
		details: (): string => prose`
			A side-effect import (\`import 'x'\`, or \`import {} from 'x'\`) binds no name. A region
			mark only means something on a name you place as \`<Name />\` or hand to \`region()\`.
		`
	},
	region_import_type_only: {
		text: (a: { host: string; line: number; names: string; spec: string }): string => prose`
			${a.host}:${a.line} — \`${a.names}\` is imported as a type with a region mark. A type is
			gone at runtime, so it cannot be a region. Import the types on their own line without
			\`with\`: \`import type { ${a.names} } from '${a.spec}';\`
		`,
		details: (): string => prose`
			\`import type\`, or a \`type\` specifier inside the braces, imports only a type. Types are
			erased before the code runs, so a region mark on one marks nothing. Keep region marks on
			value imports of components and import types on a separate line.
		`
	},
	region_binding_not_component: {
		text: (a: { host: string; at: string; name: string; use: string; fix: string }): string =>
			prose`
			${a.host}:${a.at} — \`${a.name}\` comes from a region import, but it is ${a.use} here. A
			region mark makes every name in its import a component region. If \`${a.name}\` is not a
			component, import it on its own line without \`with\`: \`${a.fix}\`
		`,
		details: (): string => prose`
			One \`with { … }\` clause covers every name its import binds, so each one becomes a
			region: a component you place as \`<Name />\` or hand on as a value (\`region(Name)\`, a
			prop, a registry). Calling it, reading a member off it, spreading it, rendering it as
			text, \`typeof\`, \`{@render}\`, \`{@html}\`, an action or a transition all mean the
			name is not a component. Usually a tool merged two imports of one module into one. Split
			them: the components keep the \`with\` clause, the rest get a plain import line.
		`
	},
	region_children_not_portable: {
		text: (a: { host: string; tag: string; server: boolean }): string => prose`
			${a.host}: <${a.tag}> has host children/snippets that cannot cross the island boundary.
			Under portable bindings, pass serializable props and put UI inside the island
			component${a.server ? ' (only the reserved `{#snippet ogygiaFallback()}` may appear at the call site).' : '.'}
		`,
		details: (): string => prose`
			A deferred region or a held region renders on its own, from its props alone, so markup
			written between its tags has nowhere to go. Pass the data as props and put the markup
			inside the component.

			A deferred region may keep one snippet at the call site: \`ogygiaFallback\`, what shows
			until its HTML arrives.
		`
	},
	region_function_prop: {
		text: (a: { at: string; tag: string; prop: string }): string => prose`
			${a.at}: island <${a.tag}> gets a function for its prop \`${a.prop}\`. This page has
			\`csr = false\`, so the island's props are sent to the browser as data, and a function
			cannot be sent that way. Keep the behavior inside the island component and pass plain
			data, or wrap the function in import.meta.og.$((…) => …) so a handle to it crosses.
			og.$ captures the locals it reads by value, so a callback that changes the page's state
			does not change it there.
		`,
		details: (): string => prose`
			An island's props travel from the server to the browser as data. A callback such as
			\`onSave={() => save()}\` cannot travel that way, and a snippet is the only function that
			can. On a route with \`csr = false\` the build refuses a function it can see in an
			island's props: an inline function, or a name the component's script or a \`{@const}\`
			binds to one. An island inside a \`{#snippet}\` handed to another island is not checked:
			that snippet crosses as browser code, so a callback there works.

			The build cannot see every function. A spread (\`{...props}\`), and a callback that comes
			from the component's own \`$props()\`, are checked only when the page renders: a function
			that takes no arguments stops the render with \`function_prop_cannot_cross\` before it runs,
			and one that takes arguments stops it once it has run and written nothing, as a snippet
			always writes its markup.

			Move the behavior into the island, so it runs where the island runs. When the island
			really must call back into code outside it, mark that function with
			\`import.meta.og.$((args) => …)\`, which crosses as a handle. The handle carries the
			locals the function reads as values, so a callback that assigns to the page's state
			changes only its own copy.
		`
	},
	region_dotted_tag: {
		text: (a: {
			host: string;
			tag: string;
			import: string;
			wake_key: string;
			render_key: string;
		}): string => prose`
			${a.host}: dotted tag \`<${a.tag}>\` is not supported for region import '${a.import}'.
			Import the leaf component on its own with \`with { ${a.wake_key}: '…' }\` (or
			\`with { ${a.render_key}: '…' }\`) instead.
		`,
		details: (): string => prose`
			A marked import becomes one region, so the build cannot reach a component hanging off it
			(\`Menu.Item\`). Import that component on its own and mark that import.
		`
	},
	dynamic_region_import: {
		text: (a: {
			host: string;
			keys: string;
			wake_key: string;
			render_key: string;
			preset_key: string;
		}): string => prose`
			${a.host}: dynamic import() with { with: { ${a.keys} } } is not supported. Mark islands
			with a static \`import X from '…' with { ${a.wake_key}: '…' }\` (or \`${a.render_key}\` /
			\`${a.preset_key}\`) — the binding becomes a portable island component. For a
			click-loaded chunk that is not an island, use plain \`await import('./Comp.svelte')\` (no
			region attributes) inside a host island. To delay a real island until click, gate a static
			region import with \`{#if}\`.
		`,
		details: (): string => prose`
			A region needs a static import and a tag the server can render, so region attributes on
			a dynamic \`import()\` do nothing (Vite drops them). Use a static marked import.

			To load a plain component on click, call \`await import('./Comp.svelte')\` with no region
			attributes, inside an island. To delay an island, put its tag behind an \`if\` block.
		`
	},
	region_import_no_specifier: {
		text: (a: { host: string; name: string; held: boolean }): string =>
			`${a.host}: ${a.held ? 'held-region import' : 'region import'} '${a.name}' needs a module specifier ($lib/…, relative, or a package specifier like 'pkg/component').`,
		details: (): string => prose`
			A marked import has no module path the build can resolve. Import the component from
			\`$lib/...\`, a relative path, or a package subpath such as \`'pkg/component'\`.
		`
	},
	snippet_reads_dollar_props: {
		text: (a: { host: string; snippet: string; name: string }): string => prose`
			${a.host}: {#snippet ${a.snippet}} crosses an island boundary but reads \`${a.name}\` —
			the host's $$-props cannot cross. Read the value into a plain host variable outside the
			snippet and use that instead.
		`,
		details: (): string => prose`
			A snippet passed into an island is rendered from the values it captures. \`$$props\` and
			\`$$restProps\` belong to the host component and cannot be captured. Read what the
			snippet needs into a plain variable in the host, outside the snippet, and use that.
		`
	},
	held_fetch_without_render: {
		text: (a: {
			host: string;
			fetch_key: string;
			render_key: string;
			wake_key: string;
			value: string;
		}): string => prose`
			${a.host}: \`${a.fetch_key}: '${a.value}'\` without \`${a.render_key}: 'deferred'\` —
			\`${a.fetch_key}\` is a hole's timing. Write \`${a.render_key}: 'deferred',
			${a.fetch_key}: '${a.value}'\` for a hole, or \`${a.wake_key}: '${a.value}'\` for an
			island.
		`,
		details: (): string => prose`
			\`fetch\` says when a deferred region's (a hole's) HTML arrives, so it only goes with
			\`render: 'deferred'\`. For a hole, write both. For an island that runs its JavaScript
			at that time, write \`wake\` instead.
		`
	},
	held_render_live: {
		text: (a: { host: string; render_key: string }): string =>
			`${a.host}: \`${a.render_key}: 'live'\` is not supported on a .ts import — use it in a .svelte file.`,
		details: (): string => prose`
			A live region is placed by a Svelte component. A \`.ts\` or \`.js\` module can only hand
			out held regions and holes, so mark the import in a \`.svelte\` file.
		`
	},
	held_render_unknown: {
		text: (a: { host: string; render_key: string; value: string }): string =>
			`${a.host}: unknown \`${a.render_key}\` '${a.value}'. Use 'deferred'.`,
		details: (): string => prose`
			In a \`.ts\` or \`.js\` module, \`render\` takes one value, \`'deferred'\`: a hole whose
			HTML is fetched from the server.
		`
	},
	hole_wake_removed: {
		text: (a: {
			host: string;
			said?: string;
			render_key: string;
			wake_key: string;
			fetch_key: string;
			wake: string;
			fetch: string;
		}): string => prose`
			${a.host}: ${a.said ?? 'this import'} sets \`${a.wake_key}: '${a.wake}'\` on a
			\`${a.render_key}: 'deferred'\` region. A deferred region ships no JS, so \`${a.wake_key}\`
			never applies: remove it. Its timing is \`${a.fetch_key}\`, when its HTML arrives:
			\`${a.render_key}: 'deferred', ${a.fetch_key}: '${a.fetch}'\`.
		`,
		details: (): string => prose`
			A deferred region (a hole) was timed with \`wake\`. \`wake\` is when an island's
			JavaScript runs, and a hole ships none: its timing is \`fetch\`, when its HTML arrives.
			Up to 0.13 \`wake\` on a hole was read as its \`fetch\`; it is a build error now. Write
			\`render: 'deferred', fetch: 'visible'\`.
		`
	},
	held_fetch_not_timing: {
		text: (a: { host: string; fetch_key: string; value: string }): string => prose`
			${a.host}: \`${a.fetch_key}: '${a.value}'\` is not a timing. Use \`${a.fetch_key}: 'load'
			| 'idle' | 'visible' | 'interaction'\` or a media query (a hole must fetch — not 'none').
		`,
		details: (): string => prose`
			\`fetch\` says when a hole's HTML arrives: \`'load'\`, \`'idle'\`, \`'visible'\`,
			\`'interaction'\` or a media query. A hole always fetches, so \`'none'\` is not one.
		`
	},
	held_marker_mixed: {
		text: (a: {
			host: string;
			name: string;
			region_key: string;
			wake_key: string;
			render_key: string;
			fetch_key: string;
		}): string => prose`
			${a.host}: a held-region import on '${a.name}' takes ONE marker — \`${a.region_key}:
			'raw'\`, \`${a.wake_key}: '…'\`, or \`${a.render_key}: 'deferred'\` (with
			\`${a.fetch_key}\` as its timing).
		`,
		details: (): string => prose`
			An import in a \`.ts\` or \`.js\` module is one kind of held region: \`region: 'raw'\`
			(no schedule), \`wake\` (an island) or \`render: 'deferred'\` (a hole, timed by
			\`fetch\`). Keep the one you mean.
		`
	},

	option_unknown: {
		text: (a: { option: string; known: string }): string =>
			`\`ogygia({ ${a.option} })\`: ogygia() has no \`${a.option}\` option. Its options are ${a.known}.`,
		details: (): string => prose`
			\`ogygia()\` was passed a key it does not have: a misspelling, or an option from an
			earlier version. It is refused rather than ignored, so nothing silently stops working.

			Features beyond regions are Vite plugins listed beside \`ogygia()\` in vite.config:
			\`content()\` from \`@ogygia/content/vite\`, \`devtools()\` from \`@ogygia/devtools/vite\`,
			\`postrender()\` from \`@ogygia/postrender/vite\`, \`barrels()\` from \`@ogygia/barrels/vite\`
			(once the \`barrels\` option). Form continuity is
			\`router: { forms: false }\`. Check the key against the options the message lists.
		`
	},
	preset_empty: {
		text: (a: { name: string }): string =>
			`presets.${a.name} is empty — a preset with nothing is a mistake.`,
		details: (): string => prose`
			A region preset names a set of import options (\`with { preset: 'card' }\`). This one sets
			none. Give it its options, or remove it.
		`
	},
	preset_key_unknown: {
		text: (a: { name: string; key: string; allowed: string }): string =>
			`presets.${a.name}: unknown key \`${a.key}\`. A preset takes ${a.allowed}.`,
		details: (): string => prose`
			A region preset holds the options a marked import takes. \`key\` is not one of them;
			\`allowed\` lists those that are.
		`
	},
	max_page_age_invalid: {
		text: (a: { value: string }): string => prose`
			maxPageAge must be a number of seconds ≥ 0 (got ${a.value}). Write e.g. \`30 * 24 *
			3600\` for 30 days, or \`0\` to turn renewal off.
		`,
		details: (): string => prose`
			\`maxPageAge\` is how long, in seconds, a page's expired region addresses may still be
			renewed. Write a number, such as \`30 * 24 * 3600\` for 30 days, or \`0\` to never renew.
		`
	},
	secret_in_client_chunk: {
		text: (a: { file: string; what: string }): string => prose`
			the client build's ${a.file} holds ${a.what}. Browsers must never be able to sign region
			addresses: the build stops.
		`,
		details: (): string => prose`
			The secret that signs region addresses, or a server module that signs with it, ended up in
			a file the browser downloads. Usually a universal or client module imports a server-only
			module, or reads \`OGYGIA_SECRET\` and puts it in its output. Find the import that brings it
			into the client and move that code to a server-only file (\`+page.server.ts\`,
			\`hooks.server.ts\`, \`$lib/server\`).
		`
	},
	secret_too_short: {
		text: (a: { min_bytes: number }): string =>
			`OGYGIA_SECRET is too short for production builds (need ≥${a.min_bytes} UTF-8 bytes).`,
		details: (): string => prose`
			\`OGYGIA_SECRET\` signs region addresses. A short key can be guessed, so a production
			build refuses it (dev accepts any). Use a long random value, such as the output of
			\`openssl rand -base64 32\`.
		`
	},
	kit_remote_src_missing: {
		text: (): string =>
			"could not locate Kit's client remote-functions (src). Use an @sveltejs/kit that publishes its `src/` (2.70.2 or later, or 3.x).",
		details: (): string => prose`
			ogygia reuses SvelteKit's own client code for remote functions, from the \`src/\` folder
			Kit publishes. This version of \`@sveltejs/kit\` does not ship it. Upgrade to 2.70.2 or
			later.
		`
	},
	package_files_not_array: {
		text: (a: { package: string; got: string }): string => prose`
			${a.package}: \`"ogygia": { "files": […] }\` must be an array of package-relative
			paths/globs (like npm's "files") — got ${a.got}.
		`,
		details: (): string => prose`
			A package puts its files on ogygia's compile surface with \`ogygia.files\` in its
			\`package.json\`: a list of paths or globs inside the package, like npm's \`files\`.
			This one is not a list of strings.
		`
	},
	package_route_config_not_array: {
		text: (a: { package: string; got: string }): string => prose`
			${a.package}: \`"ogygia": { "routeConfig": […] }\` must be an array of keys of a
			route's \`export const config\`, got ${a.got}.
		`,
		details: (): string => prose`
			A package with no Vite plugin claims the keys it reads inside a route's
			\`export const config\` with \`ogygia.routeConfig\` in its \`package.json\`, such as
			\`["postrender"]\`. This one is not a list of strings. Fix the package's manifest, or
			tell its author.
		`
	},
	package_files_escapes: {
		text: (a: { package: string; entry: string }): string =>
			`${a.package}: ogygia.files entry '${a.entry}' escapes the package.`,
		details: (): string => prose`
			An \`ogygia.files\` entry points outside its own package (\`../\`, or a symlink in the
			package that leads out of it), which would compile code the package does not own. List
			paths inside the package only.
		`
	},

	runtime_features_unnamed: {
		text: (a: { features: string }): string => prose`
			A region in this build needs the runtime's ${a.features}, but the runtime its pages load
			was named without it. The pages would load a runtime that is not there, or one that lacks
			what the region needs.
		`,
		details: (): string => prose`
			The server build names the runtime its pages load once it has compiled every module, and
			hands that name and its features to the client build, which ships that runtime. One side
			found a region needing a feature the other side's runtime does not have: a file only one of
			them compiled. This is an ogygia bug; please report it with the build's output.
		`
	},

	server_wait_own_external: {
		text: (a: { module: string }): string => prose`
			ogygia's own resolveId marked ${a.module} external, so the server build's wait for every
			module could never load it. ${BUG}
		`,
		details: (): string => prose`
			The server build waits until the bundler has compiled every module. It asks the bundler to
			resolve each one without ogygia's own resolveId, so an id only ogygia calls external
			looks like a module to load, and its load would never settle. The build stops here
			instead of waiting. ogygia's resolveId should leave externals to the bundler.
		`
	},
	server_features_late: {
		text: (a: { features: string; modules: string }): string => prose`
			${a.modules} needs the runtime's ${a.features}, but the server build compiled it after
			it had fixed which features its own code carries. The server would render that region
			without the code for it.
		`,
		details: (): string => prose`
			The server build fixes its feature word when it first loads ogygia's server code, from
			the app's source and the files packages list under \`"ogygia.files"\`. A component it
			reaches only while bundling (one from an installed package that does not list it) is
			read after that, and a feature only it needs is missing from the server's code. List the
			component in its package's \`"ogygia.files"\`, or place the region from the app's own
			source, so the server build reads it before it fixes its features.
		`
	},

	server_runtime_unnamed: {
		text: (): string => prose`
			The server build's handoff names no runtime, so the client build cannot tell which runtime
			the pages load.
		`,
		details: (): string => prose`
			The server build writes a handoff file for the client build, beside its own output, that
			names the runtime its pages load. This one names none: it was written by another ogygia
			version, or it is left over from an earlier build. Run the whole build again (server, then
			client) with one ogygia version.
		`
	},

	plugin_without_ogygia: {
		text: (a: { plugin: string }): string =>
			`\`${a.plugin}\` is listed in vite.config but \`ogygia()\` is not — add \`ogygia()\` from \`ogygia/vite\` to \`plugins\`.`,
		details: (): string => prose`
			An ogygia plugin runs inside \`ogygia()\`, so it does nothing alone. Import \`ogygia\`
			from \`ogygia/vite\` and list \`ogygia()\` first in \`plugins\`.
		`
	},
	plugin_needs_plugin: {
		text: (a: { plugin: string; needs: string; from: string }): string =>
			`\`${a.plugin}\` needs \`${a.needs}\` — add \`${a.needs}\` from \`${a.from}\` to \`plugins\` in vite.config.`,
		details: (): string => prose`
			This plugin works only beside another one, which the app does not list. Import the
			plugin it names from its package and list it beside \`ogygia()\`, before
			\`sveltekit()\`. \`postrender()\` needs \`datashake()\`: without it every deferred region
			looks the page up, and that renders the stored page again on each fetch.
		`
	},
	plugin_factory_not_called: {
		text: (): string =>
			'a function is listed in vite.config `plugins` — call the factory: `flags()`, not `flags`.',
		details: (): string => prose`
			A plugin is listed by its factory's name without calling it. Add the parentheses:
			\`flags()\`, not \`flags\`.
		`
	},
	plugin_after_sveltekit: {
		text: (a: { plugin: string }): string =>
			`\`${a.plugin}\` is listed after \`sveltekit()\` in vite.config — list \`ogygia()\` and its plugins first: \`plugins: [ogygia(), flags(), sveltekit()]\`.`,
		details: (): string => prose`
			Vite runs plugins in the order they are listed. ogygia and its plugins must see each
			module before SvelteKit does, so list them first:
			\`plugins: [ogygia(), flags(), sveltekit()]\`.
		`
	},
	plugin_name_missing: {
		text: (): string => 'a plugin definition needs a `name` (its package name).',
		details: (): string => prose`
			\`definePlugin()\` was called without a \`name\`. The name is the plugin's package name:
			ogygia resolves the package by it.
		`
	},
	plugin_listed_twice: {
		text: (a: { plugin: string }): string => `plugin \`${a.plugin}\` is listed twice.`,
		details: (): string =>
			'The same ogygia plugin appears twice in `plugins`. List it once, with all its options.'
	},
	plugin_realm_not_location: {
		text: (a: { plugin: string; realm: string }): string =>
			`plugin \`${a.plugin}\`: \`${a.realm}\` is a module location — \`import.meta.resolve('./${a.realm}.ts')\`.`,
		details: (): string => prose`
			A plugin's \`server\` and \`client\` name the module that runs there, as a location, not
			the module itself. Resolve it next to the factory:
			\`server: import.meta.resolve('./server.ts')\`.
		`
	},
	plugin_options_not_json: {
		text: (a: { plugin: string }): string =>
			`plugin \`${a.plugin}\`: \`options\` must be plain JSON (configure live objects in hooks.server.ts).`,
		details: (): string => prose`
			A plugin's \`options\` are written into the server build, so they must survive
			\`JSON.stringify\`. Set up live objects (clients, functions) in \`hooks.server.ts\`
			instead.
		`
	},
	plugin_realm_not_file: {
		text: (a: { plugin: string; realm: string; location: string }): string =>
			`plugin \`${a.plugin}\`: its \`${a.realm}\` realm \`${a.location}\` is not a file — resolve it next to the factory: \`import.meta.resolve('./${a.realm}.ts')\`.`,
		details: (): string => prose`
			A plugin's \`server\` or \`client\` location does not point at a file. Resolve it next to
			the factory, so it is the file the package ships:
			\`import.meta.resolve('./server.ts')\`.
		`
	},
	plugin_client_hooks_unread: {
		text: (a: { plugin: string; location: string }): string =>
			`plugin \`${a.plugin}\`: the build cannot read the \`hooks\` its client realm \`${a.location}\` subscribes to — write them as an object literal in \`export default defineClient({ hooks: { … } })\`.`,
		details: (): string => prose`
			The build reads which runtime hooks a plugin's browser half subscribes to from its
			file, so a hook nobody uses folds out of the runtime. That needs the default export to
			be \`defineClient({ … })\` (any part of it may sit in a module-level \`const\`), with \`hooks\` an object literal of
			plain keys: no spread, no computed key.
		`
	},
	plugin_client_hook_unknown: {
		text: (a: { plugin: string; hook: string }): string =>
			`plugin \`${a.plugin}\`: its client realm subscribes to \`${a.hook}\`, which is not a runtime hook.`,
		details: (): string => prose`
			A client realm's \`hooks\` keys must name runtime hooks (\`RuntimeHooks\` from
			\`ogygia/plugin/client\`). A misspelled one would never be called.
		`
	},
	plugin_package_unresolved: {
		text: (a: { plugin: string; root: string }): string =>
			`plugin \`${a.plugin}\`: no package by that name resolves from ${a.root} — its name must be its package name.`,
		details: (): string => prose`
			A plugin's \`name\` is its package name, and ogygia resolves the package by it from the
			app. Nothing by that name is installed there: install the package, or fix the name.
		`
	},
	route_config_key_invalid: {
		text: (a: { plugin: string; key: string }): string =>
			`plugin \`${a.plugin}\`: route config key \`${a.key}\` must be a camelCase identifier.`,
		details: (): string => prose`
			A plugin (or a package, in its manifest's \`ogygia.routeConfig\`) claimed a key of a
			route's \`export const config\` that is not a camelCase name. Use one such as
			\`postrender\`.
		`
	},
	route_config_key_claimed: {
		text: (a: { key: string; owner: string; plugin: string }): string =>
			`route config key \`${a.key}\` is claimed by both \`${a.owner}\` and \`${a.plugin}\`.`,
		details: (): string => prose`
			Two plugins claimed the same key of a route's \`export const config\`, so a route could
			not say which one it configures. One of them has to use another key.
		`
	},
	plugin_macro_name_invalid: {
		text: (a: { plugin: string; name: string }): string =>
			`plugin \`${a.plugin}\`: macro \`import.meta.og.${a.name}\` must be a camelCase name core does not own.`,
		details: (): string => prose`
			A plugin's macro is a camelCase name under \`import.meta.og\`. The names \`wire\`,
			\`$\`, \`source\`, \`store\` and \`bake\` are ogygia's own.
		`
	},
	plugin_markup_text_missing: {
		text: (a: { plugin: string }): string =>
			`plugin \`${a.plugin}\`: \`markup()\` was given no \`text\` reader.`,
		details: (): string => prose`
			A markup format says where its preprocessor reads a page as text (frontmatter, code
			fences, code spans), so a macro written there is read as a sample, not a call. Without
			it every sample would be checked as code. Pass \`text\`, a function from a page's source
			to its text ranges.
		`
	},
	plugin_macro_claimed: {
		text: (a: { name: string; owner: string; plugin: string }): string =>
			`macro \`import.meta.og.${a.name}\` is claimed by both \`${a.owner}\` and \`${a.plugin}\`.`,
		details: (): string => prose`
			Two plugins registered the same \`import.meta.og\` macro. One of them has to use another
			name.
		`
	},
	page_reads_claimed: {
		text: (a: { owner: string; plugin: string }): string =>
			`seed shaping (\`pageReads\`) is claimed by both \`${a.owner}\` and \`${a.plugin}\`.`,
		details: (): string => prose`
			Two plugins answer which \`page.data\` keys a module reads. Only one can: list one of them
			(\`datashake()\` from \`@ogygia/datashake/vite\` is the one ogygia ships).
		`
	},
	page_modules_not_absolute: {
		text: (a: { plugin: string; file: string }): string =>
			`plugin \`${a.plugin}\`: \`pageModules({ files })\` takes absolute paths (got \`${a.file}\`).`,
		details: (): string => prose`
			\`pageModules\` was given a relative file path. Pass absolute paths, for example
			resolved from the app's root.
		`
	},
	virtual_unknown: {
		text: (a: { id: string }): string => `\`${a.id}\` is not a module ogygia serves.`,
		details: (): string => prose`
			An import names a module in ogygia's namespace (\`ogygia:…\`) that no part of ogygia
			declares. Check the spelling against the modules the realm offers. If a plugin should
			serve it, check that the plugin is listed beside \`ogygia()\` in vite.config.
		`
	},
	virtual_wrong_realm: {
		text: (a: { id: string; realm: string; leg: string; via?: string }): string =>
			`\`${a.id}\` is a ${a.realm} module, and the ${a.leg} build imported it${a.via ? `, through ${a.via}` : ''}.`,
		details: (): string => prose`
			Each of ogygia's modules runs in one realm: \`ogygia:server\` on the server, \`ogygia:boot\`
			in the browser's runtime, \`ogygia:region\` in both, \`ogygia:dev\` on the dev server only.
			A server module in the browser could carry a secret into the page. Read the value on the
			server and hand the browser what it needs through props or seeds.
		`
	},
	virtual_duplicate: {
		text: (a: { id: string }): string => `\`${a.id}\` is declared twice.`,
		details: (): string => prose`
			Two declarations claim the same virtual module. Each module is declared once, by the part
			of ogygia (or the plugin) that knows its value. ${BUG}
		`
	},
	virtual_names_stale: {
		text: (a: { id: string }): string =>
			`\`${a.id}\` exports other names than the ones generated for it.`,
		details: (): string => prose`
			A value module's export names are read off its declaration when ogygia is built, so its
			realm module knows them without running it. This one now returns other names: the
			generated list is stale. Run \`node packages/core/scripts/virtual-types.ts\`. ${BUG}
		`
	},
	plugin_session_order: {
		text: (a: { hook: string; state: string }): string =>
			`The bundler called ogygia's \`${a.hook}\` hook while the plugin was ${a.state}.`,
		details: (): string => prose`
			An \`ogygia()\` plugin is made, configured (\`config\`), then resolved
			(\`configResolved\`) once: its compiler is made from the resolved build. A hook that
			needs the compiler runs after that, and the build is resolved only once per plugin. A
			bundler or a tool that calls the hooks in another order meets this. ${BUG}
		`
	},
	build_leg_unclear: {
		text: (a: { leg: string; open: number }): string =>
			a.leg
				? `The bundler called ogygia in environment \`${a.leg}\`, which never started a build.`
				: `The bundler called ogygia with no environment while ${a.open} environments build.`,
		details: (): string => prose`
			Each bundler environment (\`ssr\`, \`client\`) builds its own output, and ogygia keeps what
			each one emits apart. A call it cannot place in one environment would put one
			environment's files in the other's output. ${BUG}
		`
	}
};

const WARNED = {
	macro_script_unparsed: {
		text: (a: { file: string; dialect: string }): string => prose`
			${a.file}: a script with an import.meta.og macro call did not parse as ${a.dialect}, so
			its macro calls were left as written, and the first one to run fails.
		`,
		details: (): string => prose`
			ogygia's macros (\`import.meta.og.bake\`, \`store\`, \`wire\`, \`$\` and the
			others) read a script's syntax tree to find their calls. This script did not parse in
			the dialect named, a component's \`lang\` or a module's extension, so no call in it was
			rewritten, and the first to run reaches \`import.meta.og\`, which is not there. Said once
			for each version of the script.

			Fix the syntax error. A component script with TypeScript in it needs
			\`lang="ts"\`.
		`
	},
	imports_read_from_text: {
		text: (a: { file: string }): string => prose`
			${a.file} could not be parsed, so ogygia read its imports from its text: an import named
			in a string or a comment may be followed, and one may be missed.
		`,
		details: (): string => prose`
			ogygia reads each module's imports to know which modules island code reaches and which
			components a router page imports. It reads them from the module's parse; a module that
			does not parse is read from its text instead, which can take a word that only looks like
			an import, or miss one. Said once per file in a session, in dev and in builds made with
			\`OGYGIA_RULES=1\`.

			Fix the syntax error in the file. The bundler would fail on it too if it loads it.
		`
	},
	macro_store_returns_non_store: {
		text: (a: { file: string; line: number }): string => prose`
			${a.file}:${a.line} — this import.meta.og.store factory has a return that is provably not
			a store (undefined/null/primitive). Where that branch runs, the product crosses as plain
			data, unbranded. If it is an environment guard, return a store there too (e.g.
			writable(seed)) and guard the side effects inside the factory instead.
		`,
		details: (): string => prose`
			A store factory marked with \`import.meta.og.store\` returns something that is not a
			store on one branch (\`undefined\`, \`null\`, a number). Where that branch runs, the
			value reaches islands as plain data, not as the store.

			If the branch guards an environment (the server), return a store there too, such as
			\`writable(seed)\`, and guard the side effects inside the factory.
		`
	},
	kit_env_unpatched: {
		text: (a: { file: string }): string => prose`
			${a.file}: SvelteKit's browser \`$app/env/public\` (Kit 2: \`$env/dynamic/public\`) module is not in the shape ogygia knows,
			so it still reads only Kit's boot payload. A region that imports it on a \`csr = false\`
			page will fail to hydrate. ${BUG}
		`,
		details: (): string => prose`
			SvelteKit's browser module for \`$app/env/public\` (on Kit 2, also \`$env/dynamic/public\`) reads its dynamic public variables
			from the payload Kit's client boot writes. A \`csr = false\` page never boots Kit's
			client, so ogygia makes that module fall back to the env the server writes into the
			page. This time it could not: the module did not read the payload the way ogygia
			expects. A newer SvelteKit may have changed the module.
		`
	},
	kit_env_server_missing: {
		text: (a: { kit: string }): string => prose`
			SvelteKit 2 at ${a.kit} has no \`src/runtime/shared-server.js\`, where ogygia reads the
			public env Kit sends to the browser, so a region on a \`csr = false\` page that imports
			\`$env/dynamic/public\` reads an empty env. ${BUG}
		`,
		details: (): string => prose`
			On a \`csr = false\` page Kit's client never starts, so ogygia writes Kit's public env
			into the page for the regions that import \`$env/dynamic/public\`. On SvelteKit 2 it reads
			that env from Kit's own \`public_env\`, in \`src/runtime/shared-server.js\` of the Kit the
			app root resolves. That file was not there: a newer SvelteKit 2 may have moved it, or the
			app root resolves another copy of Kit than the one its build runs.
		`
	},
	kit_app_alias_not_kit: {
		text: (a: { app: string }): string => prose`
			Vite's \`$app\` alias points at ${a.app}, which looks like SvelteKit's runtime but is not
			in a package named \`@sveltejs/kit\`, so ogygia reads the SvelteKit the app root resolves
			instead of the one this build runs.
		`,
		details: (): string => prose`
			ogygia finds the SvelteKit that runs the build by the \`$app\` alias Kit's own Vite plugin
			adds, which points into Kit's package. This alias pointed into a folder whose package.json
			is not named \`@sveltejs/kit\` (Kit installed under another name, or an alias of the app's
			own), so ogygia fell back to the Kit the app root resolves. If that is another copy, ogygia
			reads its major version and its files, not those of the Kit that runs.
		`
	},
	kit_env_version_unread: {
		text: (a: { name: string }): string => prose`
			${a.name}: ogygia found no SvelteKit Vite plugin holding a \`version.name\`, so the
			identity on its public env channel is made without it or Kit's \`paths.base\`. Another
			app with the same package name and app dir that also has no \`sveltekit()\` plugin
			reads this app's public env as its own. Add
			\`sveltekit()\` to the plugins in vite.config.
		`,
		details: (): string => prose`
			On a \`csr = false\` page ogygia writes Kit's public env into the page beside an
			identity of the build, and an island takes that env only when the identity is its own
			build's. The identity is made from the app's package name, Kit's \`paths.base\`, the app
			dir and Kit's \`version.name\`, which ogygia reads off SvelteKit's own Vite plugin (the
			one \`sveltekit()\` adds) in the resolved plugin list. This time that list held none, so
			a federated app with the same package name and app dir is not told apart. Add
			\`sveltekit()\` to the plugins in vite.config; pass it \`version: { name }\` (a commit
			hash, say) to pin the name.
		`
	},
	scoped_css_failed: {
		text: (a: { file: string; reason: string }): string =>
			`scoped CSS for ${a.file} could not be compiled (${a.reason}) — shipping its style bodies unscoped`,
		details: (): string => prose`
			ogygia compiles a component's styles on their own to ship them with its HTML, and that
			compile failed (\`reason\`). The styles ship without Svelte's scoping, so its rules can
			reach the rest of the page. Fix the component so it compiles.
		`
	},
	package_marks_undeclared: {
		text: (a: { file: string }): string => prose`
			${a.file} uses ogygia marks, but its package declares no \`"ogygia": { "files": [...] }\`
			— the marks are IGNORED. Add the field to that package's package.json
			(npm-"files"-style paths/globs) to put it on ogygia's compile surface.
		`,
		details: (): string => prose`
			A file in a dependency marks imports for ogygia (\`with { wake }\`), but ogygia only
			compiles a package's files when the package asks for it. So the marks do nothing.

			Add \`ogygia.files\` to that package's \`package.json\`: the paths or globs ogygia
			compiles, like npm's \`files\`.
		`
	},
	runtime_marks_late: {
		text: (a: { file: string; features: string }): string => prose`
			${a.file} placed a region that needs the runtime's ${a.features}, but the build had already
			made its runtime without it: that region will not work in this build. Put the file where
			the scan reads it: under \`src/\`, or in a package that declares \`"ogygia": { "files":
			[...] }\`.
		`,
		details: (): string => prose`
			A build picks the runtime's features once, from the regions it knows when the bundler
			loads the runtime entry. This file was first reached later, while bundling, and one of
			its regions needs a feature (a lake, a \`keep\`, a held region, a deferred hole, a wake
			on interaction) the runtime was made without. The region then never wakes or never
			fills.

			ogygia reads every file under \`src/\` and every declared package file before the
			bundler starts. Move the file there, or declare it in its package's \`ogygia.files\`.
		`
	},
	server_exports_kept: {
		text: (a: { file: string; reason: string }): string => prose`
			the server build kept what ${a.file} exports and nothing imports: ${a.reason}. The server
			works as built; it is only larger than it needs to be. Please report it.
		`,
		details: (): string => prose`
			The bundler fixes a shared server chunk's exports before the build's feature word removes
			the code that used some of them, so after the bundle is made ogygia drops each export no
			chunk imports, and the code only those exports reached, by having the bundler shake the
			chunk again. When a step of that fails, the chunk is left exactly as the bundler wrote it:
			nothing is lost but bytes. This is an ogygia bug, or another plugin wrote code the pass
			cannot read.
		`
	},
	relocation_unpatched: {
		text: (a: { name: string; leg: string }): string => prose`
			the ${a.name} in the ${a.leg} build was left unpatched: a value the build fills in at the end
			never reached its chunk, so that part of the output is wrong. Please report it.
		`,
		details: (): string => prose`
			Some values are known only once the bundler has transformed every module: the \`og.$\`
			functions an app defines, and which server regions read \`page.data\`. The build writes a
			placeholder for each and fills it in as each chunk is finished. A placeholder was left in
			the output, or the module that carries it is in the output and none was filled. This is
			an ogygia bug, or another plugin rewrote the chunk after ogygia filled it.
		`
	},
	server_wait_slow: {
		text: (a: { modules: string; waited: string }): string => prose`
			the server build has waited ${a.waited} for ${a.modules} to compile, and is still waiting.
		`,
		details: (): string => prose`
			The server build fixes which runtime features its code carries once it has compiled every
			module. A module the bundler is loading may just be slow (one big transform on a cold
			machine), so the build keeps waiting for it, for up to ten minutes with none of its waits
			settling. If it never finishes, the build goes on without it and says
			\`server_wait_gave_up\`. See that code for the usual cause.
		`
	},
	server_wait_gave_up: {
		text: (a: { modules: string; waited: string }): string => prose`
			the server build waited ${a.waited} for ${a.modules} to compile, and none of its waits
			settled, so it fixed the server's runtime features without them.
		`,
		details: (): string => prose`
			The server build fixes which runtime features its code carries once it has compiled every
			module. A module that never finishes would make it wait forever, so it waits only while
			its own waits keep settling, then goes on without the modules it still waits for: after
			30 s for a module the bundler never began, after ten minutes for one it is loading. If
			one of them needs a feature nothing else does, the build stops with
			\`server_features_late\`, so the output is never wrong.

			Most often another plugin's transform loads ogygia's server runtime module
			(\`ogygia:server/runtime-flags\`) with \`this.load\`: that module waits for every module,
			the one being transformed too, so each waits on the other. Load it from that plugin only
			after the build, or import it instead. A module whose importer failed in its
			\`moduleParsed\` hook is never begun: the build reports that failure after this.
		`
	},
	island_context_unprovided: {
		text: (a: { file: string; key: string }): string => prose`
			island code ${a.file} reads getContext(${a.key}), but this app registers no ogygia
			context provider and no island code sets ${a.key}. On a csr=false page a value set with
			Svelte's setContext in a page/layout does NOT cross the island boundary — the island reads
			undefined on the client, re-renders a different tree, and Svelte discards its
			server-rendered DOM on hydration (a silent full re-render). Fix: provide ${a.key} with
			setContext / <Provide> / createContext imported from 'ogygia' (in a csr=false layout); the
			read stays getContext(${a.key}).
		`,
		details: (): string => prose`
			An island reads a context nothing in the browser provides. On a csr=false page a layout
			or page runs only on the server, so a value it sets with Svelte's \`setContext\` never
			reaches the island there. The island renders a different tree and Svelte throws its
			server HTML away.

			Provide the value with \`setContext\`, \`<Provide>\` or \`createContext\` imported from
			\`ogygia\`. The island keeps reading it with \`getContext\`. The key is a string or a
			\`Symbol.for('name')\`: both cross.
		`
	},
	region_context_key_one_off: {
		text: (a: { file: string; key: string }): string => prose`
			${a.file} sets context with ogygia's setContext under the one-off symbol ${a.key}, which
			cannot cross into regions: they read undefined in the browser. Key it with a string or
			Symbol.for('name'); or pass { islands: false } if no region reads it.
		`,
		details: (): string => prose`
			Each region wakes as its own root in the browser, so it reads context the page carries
			across. A one-off \`Symbol()\` key has no twin there: nothing in the browser can name it.
			Use a string key, or \`Symbol.for('name')\`, which the browser rebuilds from its name (or
			\`createContext\` from \`ogygia\`). If no region reads the key, set it with
			\`setContext(key, value, { islands: false })\`.
		`
	},
	region_host_skipped: {
		text: (a: { file: string; reason: string; at: string }): string =>
			`regions: skipped ${a.file}: ${a.reason}${a.at ? ` at ${a.at}` : ''} — its region imports stay plain imports`,
		details: (): string => prose`
			ogygia could not parse the component, so its marked imports were left as plain imports:
			no island, no hole. The Svelte compiler reports the parse error itself. Fix it and the
			regions come back.
		`
	},
	snippet_store_snapshot: {
		text: (a: { host: string; snippet: string; store: string; at: string }): string => prose`
			${a.host}: {#snippet ${a.snippet}} crosses an island boundary and reads \`${a.store}\`
			(at ${a.at}) — captured as a FROZEN snapshot of the store's value at render time; later
			store updates never reach the island. To make the snapshot explicit (and silence this),
			read it at host scope outside the snippet — e.g. \`const ${a.store.slice(1)}_value =
			${a.store};\` — and use that.
		`,
		details: (): string => prose`
			A snippet passed into an island reads a store with \`$\`. In plain Svelte that value is
			live. Across an island boundary the snippet is rendered once from the values it captured,
			so the island keeps the value the store had at render time.

			To say so in the code (and silence this), read the value into a host variable outside
			the snippet and use that. For a value that keeps changing, share a wired class instead.
		`
	},
	snippet_store_unverified: {
		text: (a: { host: string; snippet: string; store: string; at: string }): string => prose`
			${a.host}: {#snippet ${a.snippet}} reads \`${a.store}\` (at ${a.at}), but
			\`${a.store.slice(1)}\` is not a host declaration or import, so ogygia cannot verify it
			is a store. Its value is captured at the host anyway — if the build now errors in
			${a.host}, start there.
		`,
		details: (): string => prose`
			A snippet passed into an island reads \`$name\`, but \`name\` is not declared or imported
			in the host, so ogygia cannot tell it is a store. It captures the value at the host as if
			it were. If the build then fails in that file, this is the place to look.
		`
	},
	snippet_captures_store: {
		text: (a: { host: string; snippet: string; store: string }): string => prose`
			${a.host}: {#snippet ${a.snippet}} crosses an island boundary and captures the store
			\`${a.store}\` as an OBJECT — a host-declared store cannot cross (its functions don't
			serialize). Use its value (\`$${a.store}\`) inside the snippet, or share live state with a
			wired class instead.
		`,
		details: (): string => prose`
			A snippet passed into an island uses a store declared in the host as an object. The
			snippet's captures are serialized, and a store's functions cannot be. Read its value
			with \`$\` inside the snippet, or share live state with a wired class.
		`
	},
	sass_missing: {
		text: (): string =>
			'a server-rendered component has `<style lang="scss">` but neither `sass-embedded` nor `sass` is installed — its hole/router CSS ships unprocessed',
		details: (): string => prose`
			ogygia compiles the styles of components it serves itself (holes, router pages). One is
			written in SCSS and no Sass compiler is installed, so its CSS ships as written. Install
			\`sass-embedded\` or \`sass\`.
		`
	},
	scss_compile_failed: {
		text: (a: { file: string; reason: string }): string =>
			`${a.file}: scss compile failed — ${a.reason}`,
		details: (): string => prose`
			A component's SCSS did not compile (\`reason\`), so its style block ships as written.
			Fix the stylesheet.
		`
	},
	ts_strip_failed: {
		text: (a: { file: string; reason: string }): string =>
			`${a.file}: TypeScript strip failed — ${a.reason}`,
		details: (): string => prose`
			ogygia strips the types from a component's TypeScript script to compile its styles, and
			that failed (\`reason\`). The component's CSS may then ship unscoped. Fix the script.
		`
	},
	optimize_deps_includes_ogygia: {
		text: (a: { specifiers: string; count: number }): string => prose`
			optimizeDeps.include lists ${a.specifiers}: ogygia must not be pre-bundled in dev (the
			page would run two copies of its runtime, and islands with snippet props fail to
			hydrate). Remove ${a.count === 1 ? 'it' : 'them'}.
		`,
		details: (): string => prose`
			Vite's \`optimizeDeps.include\` lists part of ogygia. ogygia keeps itself out of Vite's
			dependency pre-bundling, and listing it brings a second copy of its runtime into the dev
			page. Remove those entries.
		`
	},
	island_handoff_write_failed: {
		text: (): string => 'could not write the server-leg island handoff:',
		details: (): string => prose`
			The server build writes which components it transformed, so the client build emits only
			the islands those pages place, and which runtime its pages load, so the client build ships
			that one. Writing it failed (the error follows the message), so the build stops: without
			it the pages could name a runtime the client build never makes.
		`
	},
	package_files_missing: {
		text: (a: { package: string; entry: string }): string =>
			`${a.package}: ogygia.files entry '${a.entry}' does not exist — skipped.`,
		details: (): string => prose`
			An \`ogygia.files\` entry in a dependency's \`package.json\` names a path that is not in
			the package. It is skipped. The package should fix or remove the entry.
		`
	},
	kit_config_unreadable: {
		text: (a: { file: string; routes: string; out: string; reason: string }): string =>
			`could not read ${a.file} for kit.files.routes / kit.outDir — using the defaults (${a.routes}, ${a.out}). ${a.reason}`,
		details: (): string => prose`
			ogygia loads \`svelte.config.js\` to find the routes folder and Kit's output folder, and
			loading it threw (the reason follows). It uses Kit's defaults. If the app moved either
			folder, fix the config so it loads.
		`
	},
	plugin_not_listed: {
		text: (a: { package: string; plugin: string; file: string }): string =>
			`${a.file} imports ${a.package}, but its plugin \`${a.plugin}\` is not listed beside ogygia() in vite.config — its build half does not run.`,
		details: (): string => prose`
			This package has a part that runs in the build (for \`@ogygia/flags\`: the module that loads
			every declaring module, so each instance knows the whole catalog from the first request, and
			the inventory, \`node_modules/.ogygia/flags-inventory.json\`). That part runs only when the
			package's plugin is listed. Add it beside
			\`ogygia()\` in vite.config \`plugins\`, before \`sveltekit()\`. Said once per build.
		`
	}
};

/** How many skipped islands the `island_chunks_not_emitted` report names before it counts the rest. */
export const SKIPPED_LISTED = 10;

/** The build's reports: printed at info level with `line(code, args)`, never warned. */
export const BUILD_REPORTS = {
	island_chunks_not_emitted: {
		text: (a: { count: number }): string =>
			`${a.count} island chunk(s) not emitted: none of their host modules is in the server bundle (unreachable from this build's routes).`,
		details: (): string => prose`
			The client build found islands that no route of this build renders through any of their
			hosts, so it left their chunks out. An island whose host a route renders always ships,
			whatever its other hosts. A skipped island is a problem only when a page should have it:
			then the route that renders one of its hosts is missing from the build.

			The lines below the report name each island's component file, its region id (one
			component is two islands when it wakes two ways) and the hosts a route must render for it
			to ship, root-relative. A long list names the first ${SKIPPED_LISTED} and counts the
			rest.
		`
	},
	page_seed_report: {
		text: (a: { islands: number; pinned: number; keys: number; unpinned: number }): string =>
			`page seed: ${a.islands} island${a.islands === 1 ? '' : 's'} read page.data — ${a.pinned} pinned to ${a.keys} key${a.keys === 1 ? '' : 's'}, ${a.unpinned} ship all of it`,
		details: (): string => prose`
			An island that reads \`page.data\` gets a copy of it in the page. When the build can see
			which keys it reads, the island is pinned to them and only those ship. When it cannot (the
			whole object is spread, passed on, or read with a computed key), the island ships all of
			\`page.data\`.

			The lines below the report name the modules that made an island ship everything, with
			the reason. Read the keys you need by name there, and the copy shrinks.
		`
	},
	page_read_report: {
		text: (a: { readers: number; regions: number }): string =>
			a.readers === 0
				? `page lookups: none of ${a.regions} server region${a.regions === 1 ? '' : 's'} read their page, so none looks it up`
				: `page lookups: ${a.readers} of ${a.regions} server region${a.regions === 1 ? '' : 's'} read their page, so each request for one looks its page up`,
		details: (): string => prose`
			A region rendered in its own request (a deferred region, a held region a remote call
			renders) does not have its page's data. When its code reads \`page.data\`,
			\`page.params\` or \`page.route\`, the server asks the page for them first: one more run
			of the page's server \`load\` functions per request.

			The lines below the report group those regions by the module that made them read, with
			what it reads, then name each region with the first import chain from its component to
			that module: the modules that make the most regions read, a few chains each. Build with
			\`OGYGIA_PROFILE=1\` to list every chain. A region you expected to read nothing usually
			imports a shared module that reads the page. Read only the keys you need there, or move
			the read out of the module the region imports, and the region stops looking its page up.

			A region counted as reading nothing that reads its page anyway renders without its page's
			data. A rules build catches that: build with \`OGYGIA_RULES=1\`, render the region, and
			the server says \`rule_hole_page_read_unpredicted\` with the region it was.
		`
	},
	page_reads_unshaken: {
		text: (a: { regions: number }): string =>
			`page lookups: no seed-shaping plugin is listed, so each request for one of ${a.regions} server region${a.regions === 1 ? '' : 's'} looks its page up`,
		details: (): string => prose`
			A region rendered in its own request looks its page up first when its code may read
			\`page.data\`, \`page.params\` or \`page.route\`: one more run of the page's server
			\`load\` functions per request. Without a seed-shaping plugin the build does not read what
			each module takes from the page, so it cannot tell which regions read nothing, and every
			one looks its page up. List \`datashake()\` beside \`ogygia()\` and the build reads each
			module for what it takes, then reports which regions still read their page and why.
			Said once per build.
		`
	},
	page_reads_kit_unresolved: {
		text: (): string =>
			'page lookups: $app/state and $app/stores did not resolve in the server build, so each request for a server region looks its page up',
		details: (): string => prose`
			The build finds Kit's page modules by resolving \`$app/state\` and \`$app/stores\` as the
			server build does, then marks a region as reading its page when its code imports them.
			Neither resolved here, so no region can be told apart, and each one looks its page up
			first: one more run of the page's server \`load\` functions per request. A SvelteKit
			build sets the \`$app\` alias; a build without it (a test harness, a custom Vite config)
			gets this answer.
		`
	}
};

/** The warnings: `warn(code, args, ...rest)`, then the build's reports ({@link BUILD_REPORTS}). */
export const BUILD_WARNINGS: typeof WARNED & typeof BUILD_REPORTS = { ...WARNED, ...BUILD_REPORTS };

type Build = MessagesOf<typeof BUILD_ERRORS, typeof BUILD_WARNINGS>;
const build: Build = define_messages(BUILD_ERRORS, BUILD_WARNINGS);
export const OgygiaError: Build['OgygiaError'] = build.OgygiaError;
export const warn: Build['warn'] = build.warn;
/** A code's line as a string, for a logger that takes one (Rollup's `this.warn`). */
export const line: Build['line'] = build.line;
