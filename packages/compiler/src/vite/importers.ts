/** What {@link importers_in} reads from a hook's `this`: the bundler's module info, and its
 *  environment (a dev server's has a module graph). */
export interface ImportersSource {
	getModuleInfo(id: string): object | null;
	environment?: object;
}

interface DevModuleGraphImporters {
	getModuleById(id: string): { importers: ReadonlySet<{ id: string | null }> } | undefined;
}

/**
 * Who imported a module, as the bundler knows it: its module info's `importers`, or, where the info
 * does not carry them (Vite 8's dev server throws on the key), the dev environment's module graph.
 * `undefined` when neither knows, so an import chain names just the module. It never throws: every
 * import chain in a refusal reads importers through it.
 */
export function importers_in(
	source: ImportersSource
): (id: string) => readonly string[] | undefined {
	return (id) => {
		const info = source.getModuleInfo(id);
		if (info && 'importers' in info && Array.isArray(info.importers))
			return info.importers as string[];
		const env = source.environment;
		const graph =
			env && 'moduleGraph' in env
				? (env.moduleGraph as DevModuleGraphImporters | undefined)
				: undefined;
		const node = graph?.getModuleById(id);
		if (!node) return undefined;
		const ids: string[] = [];
		for (const importer of node.importers) if (importer.id !== null) ids.push(importer.id);
		return ids;
	};
}
