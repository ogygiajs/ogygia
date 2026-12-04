// The errors `profilePage` throws, worded as a Node script prints them: each refusal (not mounted,
// redirected, locked with and without a key, busy, not JSON with and without a body, too slow, an
// option refused) and its page's details.
import { bench } from '@bench/heisenbench/bench';
import { DEVTOOLS_REPORT_ERRORS } from '../src/messages/report.ts';

bench(
	'profiler report messages: every refusal, worded with its details',
	({ origins }) => {
		const e = DEVTOOLS_REPORT_ERRORS;
		let n = 0;
		for (let i = 0; i < origins; i++) {
			const origin = `https://app${i}.example.com`;
			n += e.devtools_profiler_not_mounted.text({ base: '/__ogygia/profiler', origin }).length;
			n += e.devtools_profiler_redirected.text({ origin, to: 'https://example.com/' }).length;
			n += e.devtools_profiler_locked.text({ origin, key: i % 2 ? 'k' : '' }).length;
			n += e.devtools_profiler_busy.text({ origin, holder: 'a page profile' }).length;
			n += e.devtools_profiler_not_json.text({
				status: 502,
				body: i % 2 ? 'Bad Gateway' : ''
			}).length;
			n += e.devtools_profiler_timeout.text({ route: '/', origin, ms: 90_000 }).length;
			n += e.devtools_profiler_bad_option.text({
				name: 'base',
				value: `:${4000 + i}/x`,
				want: 'a path on the page’s origin, starting with exactly one /'
			}).length;
		}
		for (const m of Object.values(e)) n += m.details().length;
		return n;
	},
	{ setup: () => ({ origins: 12 }), scale: (_ctx, k) => ({ origins: 12 * k }) }
);
