// The one batch rule (`group_batches`), as the server runs it on every page with early holes and
// the runtime on every set of holes that start together: forty holes over two paths, a ttl hole and
// a call signed twice among them.
import { bench } from '@bench/heisenbench/bench';
import { group_batches } from '../src/batches.ts';

const holes = (n: number): string[] =>
	Array.from({ length: n }, (_, i) => {
		const path = i % 4 === 3 ? '/b/__ogygia__' : '/__ogygia__';
		const ttl = i % 10 === 9 ? '&ttl=60' : '';
		const props = i % 13 === 12 ? `p${i - 1}` : `p${i}`;
		return `${path}?id=bbbbbbbbbbbb&props=${props}&exp=9999999999${ttl}&sig=s${i}`;
	});

bench(
	'batch groups: forty holes, two paths, ttl holes and a call signed twice',
	({ list }) => {
		const { batches, alone } = group_batches(list);
		return batches.length + alone.length;
	},
	{
		setup: () => ({ list: holes(40) }),
		scale: (_, k) => ({ list: holes(40 * k) })
	}
);
