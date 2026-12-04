import { bench } from '@bench/heisenbench/bench';
import { nonces } from '../src/index.ts';

bench(
	'nonces: a full memory under steady load, keys expiring as new ones come',
	({ n, max }) => {
		const seen = nonces({ max });
		let taken = 0;
		let again = 0;
		for (let i = 0; i < n; i++) {
			if (seen.take(`k${i}`, i + max + (i % 7), i) === 'taken') taken++;
			if (seen.take(`k${i >> 1}`, i + max, i) === 'seen') again++;
		}
		return taken + again + seen.size;
	},
	{ setup: () => ({ n: 400, max: 64 }), scale: (_ctx, k) => ({ n: 400 * k, max: 64 * k }) }
);
