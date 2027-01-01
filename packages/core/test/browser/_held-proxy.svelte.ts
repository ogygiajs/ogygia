/** A value as an app holding it in `$state` hands it on: a new deep proxy per assignment. */
export function proxied<T extends object>(v: T): T {
	const s = $state({ v });
	return s.v;
}
