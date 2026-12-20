import { dedent } from '@ogygia/core/plugin/utils';
import type { Heading, Source, SourceEntry } from '../src/index.ts';

/** The meta of a page these tests make. */
export type Meta = { headings: Heading[] };

/** A source that serves `entries`, in order. */
export function from_array(entries: SourceEntry<Meta>[]): Source<Meta> {
	const map = new Map(entries.map((e) => [e.id, e]));
	return { get: async (id) => map.get(id) ?? null, refs: async () => entries.slice() };
}

/** A docs page `id`, the `n`th, whose markdown is its title and one line. */
export const page = (id: string, n: number, data: Record<string, unknown>): SourceEntry<Meta> =>
	({
		id,
		filePath: `content/docs/0${n}-${id}/+doc.svx`,
		order: [n],
		data,
		meta: { headings: [] },
		source: async () => dedent`
			# ${String(data.title)}

			The ${id} page.
		`
	}) as unknown as SourceEntry<Meta>;
