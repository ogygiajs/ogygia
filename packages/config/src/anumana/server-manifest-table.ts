/**
 * The server-region table of core's server-manifest stub (core/test/_stubs/
 * server.server-manifest-table.ts) for anumana (./server.ts): the same table, whose loaders are the
 * ones it is given. The stub's own reach each region's module by an `import()` of a URL it builds,
 * which anumana refuses while modules load; no model loads a server region.
 */
export type Loader = () => Promise<{ default: unknown }>;

export const given = new Map<string, Loader>();
export let regions: Record<string, Loader> = {};

export function set_table(table: Record<string, Loader>): Promise<void> {
	given.clear();
	for (const id of Object.keys(table)) given.set(id, table[id]!);
	regions = { ...table };
	return Promise.all(Object.values(regions).map(load)).then(nothing);
}

function load(this: void, loader: Loader): Promise<unknown> {
	return loader();
}

function nothing(this: void): void {}
