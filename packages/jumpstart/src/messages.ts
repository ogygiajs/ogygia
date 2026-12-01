import { define_messages, prose, type MessagesOf } from '@ogygia/core/internal/messages';

/** The errors: `throw new OgygiaError(code, args)`. */
export const JUMPSTART_ERRORS = {
	jumpstart_option_unknown: {
		text: (a: { key: string }): string =>
			`jumpstart: no option named \`${a.key}\` (the one option is \`external\`)`,
		details: (): string => prose`
			\`jumpstart()\` takes one option, \`external\`: the packages that stay outside the server
			bundle. A key it does not know would be ignored without a word, so the build stops
			instead. Check the spelling.
		`
	},
	jumpstart_external_invalid: {
		text: (a: { value: string }): string =>
			`jumpstart: \`external\` takes a list of package names, and got ${a.value}`,
		details: (): string => prose`
			\`jumpstart({ external })\` is a list of package names, the way Vite's
			\`resolve.external\` takes them: \`external: ['sharp', '@acme/db']\`. Each one stays
			outside the server bundle and is imported from \`node_modules\` at run time.
		`
	},
	jumpstart_await_cycle: {
		text: (a: { module: string; cycle: string }): string =>
			`jumpstart: ${a.module} awaits at its top level under the import cycle ${a.cycle}, which Rolldown's strictExecutionOrder never finishes running`,
		details: (): string => prose`
			\`jumpstart()\` builds the server with Rolldown's \`strictExecutionOrder\`, so each module
			runs when it would without it. Rolldown cannot yet run a module that awaits at its top
			level when it sits in, or below, a cycle of static imports (a barrel \`index.js\` that
			re-exports \`db.js\`, which awaits, and \`auth.js\`, which imports the barrel back): the
			server would never finish starting (rolldown/rolldown#9548).

			\`vite build\` builds the server a second time without \`strictExecutionOrder\` and says so
			(\`jumpstart_run_order\`). A build started from code, with Vite's \`build()\`, cannot build
			again, so it stops here. Break the cycle (import \`db.js\` itself, not the barrel), move
			the await into a function, or set
			\`environments.ssr.build.rolldownOptions.output.strictExecutionOrder: false\` in the Vite
			config, which jumpstart then keeps (every bundled dependency then runs at server start).
		`
	}
};

/** The warnings: `warn(code, args)`; the build's report prints with `line(code, args)`. */
export const JUMPSTART_WARNINGS = {
	jumpstart_external: {
		text: (a: { count: string; list: string }): string =>
			`jumpstart: ${a.count} outside the server bundle: ${a.list}`,
		details: (): string => prose`
			\`jumpstart()\` bundles every dependency into the server build, so a cold start reads a
			few files instead of hundreds. This line names each package the server build still
			imports from \`node_modules\` at run time, and why: it is listed in
			\`jumpstart({ external })\`, it is external in the Vite config (\`resolve.external\` or
			\`ssr.external\`), or Vite or another plugin kept it out. The deploy needs each one
			installed.

			A package that cannot be bundled (a native addon, a package that reads files next to its
			own module, one that must be a single instance) goes in \`external\`.
		`
	},
	jumpstart_file_beside: {
		text: (a: { count: string; list: string }): string =>
			`jumpstart: ${a.count} may read a file beside a module the server bundle moves: ${a.list}`,
		details: (): string => prose`
			\`jumpstart()\` bundles every dependency into the server build, so a module no longer
			sits in its package's folder. A module that reads a file next to itself
			(\`new URL('./data.wasm', import.meta.url)\`, \`path.join(__dirname, 'x.json')\`, its
			folder from \`import.meta.url\` joined where it is found or held in a variable and joined,
			\`import.meta.resolve('./x')\`,
			a \`createRequire\` require of a relative path) then looks in the wrong place, and fails
			when it runs: the first time a page that imports it loads. The build cannot tell whether
			the read happens, so this line names each package whose code has such a path.

			After the build, load a page that imports each named package once. A package that fails
			there goes in \`jumpstart({ external })\`, so it stays in \`node_modules\` beside its
			files.
		`
	},
	jumpstart_run_order: {
		text: (a: { reason: string }): string =>
			`jumpstart: every bundled dependency runs at server start: ${a.reason}`,
		details: (): string => prose`
			Without \`jumpstart()\`, a dependency that only some pages import runs when the first of
			them loads. Bundled, it runs then too, but only when Rolldown's \`strictExecutionOrder\`
			builds the server, which keeps each module's run time. This build could not use it, for
			the reason the line gives, so every bundled dependency runs when the server starts, and
			when Kit's build reads the routes. A module that needs your hooks to run first (a
			message formatted with a locale they set), or that opens a connection, then runs too
			early.

			On a Rolldown before 1.3.3 (which never finishes a SvelteKit 2 server build with
			\`strictExecutionOrder\`): update Rolldown to 1.3.3 or later, which Vite 8.4 or later
			installs with a fresh lockfile. For a module that awaits at its top level under an
			import cycle (\`jumpstart_await_cycle\`): break the cycle, or move the await into a
			function. Until then, a package that must not run at start goes in
			\`jumpstart({ external })\`.
		`
	},
	jumpstart_external_none: {
		text: (): string => `jumpstart: every dependency is inside the server bundle`,
		details: (): string => prose`
			\`jumpstart()\` bundled every dependency into the server build: it imports nothing from
			\`node_modules\` at run time. A package that cannot be bundled (a native addon, a package
			that reads files next to its own module, one that must be a single instance) goes in
			\`jumpstart({ external })\`.
		`
	}
};

type Own = MessagesOf<typeof JUMPSTART_ERRORS, typeof JUMPSTART_WARNINGS>;
const own: Own = define_messages(JUMPSTART_ERRORS, JUMPSTART_WARNINGS);
/** `throw new OgygiaError(code, args)`; `warn(code, args)` logs; `line(code, args)` is the line as a
 *  string. */
export const OgygiaError: Own['OgygiaError'] = own.OgygiaError;
export const warn: Own['warn'] = own.warn;
export const line: Own['line'] = own.line;
