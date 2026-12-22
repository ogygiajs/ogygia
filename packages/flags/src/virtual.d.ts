declare module 'virtual:ogygia/flags-members' {
	export const modules: Readonly<Record<string, () => Promise<unknown>>>;
	/** In dev: the committed catalog snapshot (`flags.catalog.json`), when the app has one. */
	export const snapshot: unknown;
}
