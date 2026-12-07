import { cache } from '@ogygia/machine';
import { line } from '../messages/island.ts';

const said = cache<string, true>({ name: 'left-behind context lines', max: 1024 });

/** Says on the server that a `setContext` store with a method of its own stayed behind: once per
 *  key and method per process, up to 1,024 pairs. */
export function say_left_behind(
	key: string,
	where: string,
	method: string,
	accessor: boolean | undefined
): void {
	const pair = `${key}\0${method}`;
	if (said.has(pair)) return;
	said.set(pair, true);
	console.warn(line('store_method_cannot_cross', { where, method, accessor }));
}
