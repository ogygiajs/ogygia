/**
 * Every message the testing package prints: its code, its wording, and what to do about it
 * (`@ogygia/core/internal/messages` is the system).
 *
 *   throw new OgygiaError('testing_api_absent');
 *   warn('testing_engine_older', { at, version, expected });
 *
 * @packageDocumentation
 */
import { define_messages, prose, type MessagesOf } from '@ogygia/core/internal/messages';

/** The errors: `throw new OgygiaError(code, args)`. */
export const TESTING_ERRORS = {
	testing_api_absent: {
		text: (): string => prose`
			ogygia's testing API is not in this page. List \`testing()\` from @ogygia/testing/vite beside
			ogygia() (\`plugins: [ogygia(), testing(), sveltekit()]\`), or keep the devtools dock on
			(\`plugins: [ogygia(), devtools(), sveltekit()]\`), then restart the dev server or rebuild, and
			open a page of that app.
		`,
		details: (): string => prose`
			The test waited for the page's testing API (\`window.__ogygia_testing\`) and it never
			answered. The engine a test injects answers once the app's runtime feeds it, which takes
			\`testing()\` or the devtools dock: the app lists neither (\`devtools({ dock: false })\` is
			neither), the page is not one of the app's, or the page loaded before the engine was
			injected.

			List \`testing()\` (from \`@ogygia/testing/vite\`) beside \`ogygia()\` in vite.config and
			restart the dev server or rebuild. With \`new Ogygia(driver)\`, make it, and wait for its
			\`addInitScript\`, before the first page load.
		`
	},
	testing_devtools_absent: {
		text: (): string => prose`
			the page's devtools never appeared, so trace() has nothing to read. List devtools()
			beside ogygia() in vite.config (\`plugins: [ogygia(), devtools(), sveltekit()]\`, its dock
			left on); on a build, load the page with \`?og-devtools=on\` (or \`turnOnDevtools\`
			before it loads).
		`,
		details: (): string => prose`
			\`trace()\` reads the runtime's events from the page's devtools
			(\`window.__ogygia_devtools\`), and waited for them up to the \`timeout\` option. They
			never appeared: the app runs without the devtools plugin, or a build has them off for
			this browser.

			List \`devtools()\` (from \`@ogygia/devtools/vite\`) beside \`ogygia()\` in vite.config
			and restart the dev server or rebuild. A build turns them on per browser: load the page
			with \`?og-devtools=on\`, or call \`turnOnDevtools(page)\` before it loads.
		`
	}
};

/** The warnings: `warn(code, args, ...rest)`. */
export const TESTING_WARNINGS = {
	testing_engine_older: {
		text: (a: { at: string; version: number; expected: number }): string => prose`
			the page${a.at ? ` at ${a.at}` : ''} runs an older testing engine (version ${a.version},
			this package expects ${a.expected}): its reports lack instance keys, finding names,
			counts.cls and what started each navigation. Filled in where the test side knows
			(navigations).
		`,
		details: (): string => prose`
			The site under test was built with an older ogygia than this \`@ogygia/testing\`, so its
			testing engine answers less: no instance keys, no finding names, no \`counts.cls\`, no
			cause for each navigation. The test side fills in what it can. Said once per site.

			Update the site's ogygia packages to the version of \`@ogygia/testing\`.
		`
	}
};

type Own = MessagesOf<typeof TESTING_ERRORS, typeof TESTING_WARNINGS>;
const own: Own = define_messages(TESTING_ERRORS, TESTING_WARNINGS);
/** `throw new OgygiaError(code, args)`; `warn(code, args, ...rest)` logs; `line(code, args)` is the
 *  line as a string. */
export const OgygiaError: Own['OgygiaError'] = own.OgygiaError;
export const warn: Own['warn'] = own.warn;
export const line: Own['line'] = own.line;
