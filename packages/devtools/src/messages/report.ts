/**
 * The messages `profilePage` (`@ogygia/devtools/report`) throws: a Node script reads them, so they
 * are always worded.
 *
 *   throw new OgygiaError('devtools_profiler_locked', { origin, key: '' });
 *
 * @packageDocumentation
 */
import { define_messages, prose, type MessagesOf } from '@ogygia/core/internal/messages';

/** The errors: `throw new OgygiaError(code, args)`. */
export const DEVTOOLS_REPORT_ERRORS = {
	devtools_profiler_not_mounted: {
		text: (a: { base: string; origin: string }): string => prose`
			The profiler is not mounted at ${a.base} on ${a.origin}. Turn it on in vite.config:
			\`devtools({ profiler: true })\` from \`@ogygia/devtools/vite\`, listed beside
			\`ogygia()\`, then restart the server.
		`,
		details: (): string => prose`
			\`profilePage()\` asked the app for its profiler and got a 404: the app runs without it,
			or it is mounted at another path.

			List \`devtools({ profiler: true })\` (from \`@ogygia/devtools/vite\`) beside
			\`ogygia()\` in vite.config and restart the server; \`ogygia.handle()\` mounts it. If
			it is mounted elsewhere (\`devtools({ profiler: { path } })\`), pass that path as
			\`base\`.
		`
	},
	devtools_profiler_bad_option: {
		text: (a: { name: string; value: string; want: string }): string =>
			`profilePage() refused \`${a.name}: ${a.value}\`: ${a.want}. Nothing was sent.`,
		details: (): string => prose`
			\`profilePage()\` checks its options before it sends anything. \`base\` is the profiler's
			path on the page's own origin, so it starts with exactly one \`/\` (\`/__profiler\`):
			anything else could move the request, and the profiler's key with it, to another host
			or port. \`runs\` and \`timeout\` are finite numbers.
		`
	},
	devtools_profiler_redirected: {
		text: (a: { origin: string; to: string }): string => prose`
			The profiler on ${a.origin} redirected to ${a.to}. profilePage() does not follow it, so
			the profiler's key stays on ${a.origin}. Point it at the profiler itself.
		`,
		details: (): string => prose`
			Every request \`profilePage()\` sends carries the profiler's key (the
			\`x-profiler-key\` header), so it follows no redirect: a redirect could hand the key to
			another server. Its one expected redirect, to the profiler's own login page, means the
			profiler is locked.

			Pass the URL of the app that serves the profiler, as it answers without a redirect (the
			final origin, with \`https\` if it redirects \`http\`), or its mount path as \`base\`.
		`
	},
	devtools_profiler_locked: {
		text: (a: { origin: string; key: string }): string =>
			a.key
				? `The profiler on ${a.origin} rejected that key: it is still locked. Check the profiler's secret.`
				: `The profiler on ${a.origin} is locked. Pass its secret as \`key\` (or set OGYGIA_PROFILER_SECRET).`,
		details: (): string => prose`
			The profiler sent \`profilePage()\` to its login page, or answered 401 or 403: it has a
			secret, and the request did not carry it, or carried another.

			Pass the profiler's secret as \`key\` (it goes in the \`x-profiler-key\` header), or set
			\`OGYGIA_PROFILER_SECRET\` in the script's environment. Ask whoever runs the app for it.
		`
	},
	devtools_profiler_busy: {
		text: (a: { origin: string; holder: string }): string => prose`
			The profiler on ${a.origin} is busy: ${a.holder} holds it, and it may be someone
			else's, so profilePage() leaves it alone. Wait for it to end and retry (the dashboard's
			Reset takes it over, if it is yours and stuck).
		`,
		details: (): string => prose`
			The profiler records one thing at a time. Another recording holds it: a window someone
			started from the dashboard, a test's recording, or another page profile. Taking it would
			end that person's recording, so \`profilePage()\` does not.

			A page profile whose request died before it cleaned up is stale once it passes its cap:
			\`profilePage()\` clears that one itself and records once more. Anything else, wait for it
			to end and retry.
		`
	},
	devtools_profiler_not_json: {
		text: (a: { status: number; body: string }): string =>
			`The profiler did not answer JSON (HTTP ${a.status}). ${a.body || '(check the profiler key and the page path)'}`,
		details: (): string => prose`
			\`profilePage()\` asked for a page profile and the answer was not the profiler's JSON
			report: an error page, a proxy in front of the app, or a path the app does not serve. The
			message quotes the start of the answer's words; the link never carries them.
		`
	},
	devtools_profiler_timeout: {
		text: (a: { route: string; origin: string; ms: number }): string => prose`
			Recording ${a.route} on ${a.origin} took over ${Math.round(a.ms / 1000)}s and was
			stopped. Try fewer \`runs\`, or a longer \`timeout\`; on a host that ends long
			requests (serverless), download the .ogp from the profiler's dashboard and read it
			with \`ogp_decode\`.
		`,
		details: (): string => prose`
			\`profilePage()\` waits at most \`timeout\` ms (90 s by default) for the whole profile:
			the checks, every render it records, and the report. This one took longer, so it was
			stopped and nothing is kept.

			Ask for fewer \`runs\`, or give it a longer \`timeout\`. A serverless host may end the
			request before the profiler answers: download the encrypted \`.ogp\` from the
			profiler's dashboard instead, and open it with \`ogp_decode\` and \`report_json\`.
		`
	}
};

type Own = MessagesOf<typeof DEVTOOLS_REPORT_ERRORS, Record<string, never>>;
const own: Own = define_messages(DEVTOOLS_REPORT_ERRORS, {});
/** `throw new OgygiaError(code, args)`, worded wherever it runs. */
export const OgygiaError: Own['OgygiaError'] = own.OgygiaError;
