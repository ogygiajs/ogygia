// The error `trace()` throws when a page has no devtools, worded with its details.
import { bench } from '@bench/heisenbench/bench';
import { TESTING_ERRORS } from '../src/messages.ts';

bench(
	'testing messages: a page without devtools, worded with its details',
	({ pages }) => {
		const m = TESTING_ERRORS.testing_devtools_absent;
		let n = 0;
		for (let i = 0; i < pages; i++) n += m.text().length + m.details().length;
		return n;
	},
	{ setup: () => ({ pages: 12 }), scale: (_ctx, k) => ({ pages: 12 * k }) }
);
