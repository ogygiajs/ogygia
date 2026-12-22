declare module 'virtual:ogygia/flags-members' {
	export const modules: Readonly<Record<string, () => Promise<unknown>>>;
}
