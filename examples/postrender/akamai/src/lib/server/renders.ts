// How many times this process rendered each page: a page served from a kept copy shows the number
// of the render that was kept.
const counts = new Map<string, number>();

export function rendered(path: string): number {
	const n = (counts.get(path) ?? 0) + 1;
	counts.set(path, n);
	return n;
}
