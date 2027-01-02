import { existsSync, globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { preprocess, type PreprocessorGroup } from 'svelte/compiler';
import { strip_markup_ts } from './strip-ts.ts';

export { strip_markup_ts };

export interface SvelteOptions {
	/** the package root the other paths are relative to (default: the working directory) */
	root?: string;
	/** the source dir holding the components (default: `src`) */
	src?: string;
	/** the output dir, tsdown's `outDir` (default: `dist`) */
	out?: string;
	/** preprocessors for the script and style (default: vite-plugin-svelte's `vitePreprocess({ script: true })`) */
	preprocess?: PreprocessorGroup | PreprocessorGroup[];
	/** generate `.svelte.d.ts` beside each component (default: true; needs `svelte2tsx` and `typescript`) */
	dts?: boolean;
	/** the tsconfig the component types are emitted with, relative to `root` (default:
	 *  `tsconfig.json`); when it does not exist, the nearest one from `src` up */
	tsconfig?: string;
}

const DTS_TSCONFIG = '.svelte-dts.tsconfig.json';

interface EmitContext {
	emitFile(file: { type: 'asset'; fileName: string; source: string | Uint8Array }): string;
}

interface OutputFile {
	type: 'asset' | 'chunk';
	fileName: string;
	name?: string;
	facadeModuleId?: string | null;
	source?: string | Uint8Array;
}

interface OutputTarget {
	dir?: string;
	format?: string;
}

const slash_relative = (dir: string, abs: string) => relative(dir, abs).split('\\').join('/');

const RELATIVE_TS_SPECIFIER =
	/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"\n]+?)\.ts\2/g;

/** A shipped component sits beside the BUILT modules: its relative `./x.ts` imports (static, dynamic,
 *  or a JSDoc `import('./x.ts')` type) name `./x.js`, the way tsdown rewrites the `.ts` sources. */
export function js_specifiers(source: string): string {
	return built_specifiers(source, '.js');
}

function built_specifiers(source: string, extension: string): string {
	return source.replace(
		RELATIVE_TS_SPECIFIER,
		(_all, before: string, quote: string, path: string) =>
			`${before}${quote}${path}${extension}${quote}`
	);
}

/** What the build writes in place of a source's `.ts` (`.js`, `.mjs`, `.es.js`), read off a module
 *  that keeps its source's name; undefined when none does. */
function built_extension(files: Iterable<OutputFile>): string | undefined {
	for (const { type, name, fileName, facadeModuleId } of files) {
		if (type !== 'chunk' || !name || /\.d\.[cm]?ts$/.test(fileName)) continue;
		if (!facadeModuleId?.split('\\').join('/').endsWith(`/${name}.ts`)) continue;
		if (fileName.startsWith(`${name}.`)) return fileName.slice(name.length);
	}
	return undefined;
}

/** The config file nearest to `src`, upwards: in one folder, a tsconfig before a jsconfig. */
function nearest_config(src: string): string | undefined {
	for (let dir = src; ; dir = dirname(dir)) {
		const found = ['tsconfig.json', 'jsconfig.json']
			.map((name) => join(dir, name))
			.find((path) => existsSync(path));
		if (found !== undefined || dir === dirname(dir)) return found;
	}
}

/** Writes the config the component types are emitted with: the library's own, isolatedDeclarations
 *  off. Returns its path, or undefined for a jsconfig, which svelte2tsx finds and uses as it is. */
function write_types_config(root: string, src: string, named: string): string | undefined {
	const base = existsSync(named) ? named : nearest_config(src);
	if (base === undefined)
		throw new Error(
			`@ogygia/tsdown-plugin-svelte: no tsconfig.json for the component types: ${named} does not exist, and no folder from ${src} up has a tsconfig.json or jsconfig.json. Add one to ${root}, or pass \`dts: false\` to ship no component types.`
		);
	if (base !== named && basename(base) === 'jsconfig.json') return undefined;
	const outside = base !== named && slash_relative(root, dirname(base)).startsWith('..');
	const scratch = join(base === named || outside ? root : dirname(base), DTS_TSCONFIG);
	writeFileSync(
		scratch,
		JSON.stringify({
			extends: `./${slash_relative(dirname(scratch), base)}`,
			compilerOptions: { isolatedDeclarations: false },
			...(outside ? { include: [`${slash_relative(root, src) || '.'}/**/*`], files: [] } : {})
		})
	);
	return scratch;
}

async function default_preprocess(): Promise<PreprocessorGroup> {
	try {
		const { vitePreprocess } = await import('@sveltejs/vite-plugin-svelte');
		return vitePreprocess({ script: true });
	} catch {
		throw new Error(
			'@ogygia/tsdown-plugin-svelte: pass `preprocess`, or install @sveltejs/vite-plugin-svelte for the default'
		);
	}
}

/**
 * A tsdown plugin that ships a library's Svelte components the way svelte-package does: each
 * `.svelte` under `src` lands in the output dir as preprocessed, uncompiled, TypeScript-free source
 * with a `.svelte.d.ts` beside it, and each `.css` is copied as it is. Relative `./x.ts` imports
 * in both name the module the build writes for it (`./x.js`, `./x.mjs`).
 */
export function svelte(options: SvelteOptions = {}) {
	const root = resolve(options.root ?? process.cwd());
	const src = resolve(root, options.src ?? 'src');
	const out = resolve(root, options.out ?? 'dist');
	const named_config = resolve(root, options.tsconfig ?? 'tsconfig.json');
	/** each component as it ships, its relative imports still naming `.ts` */
	const components = new Map<string, string>();
	/** per output folder, the extension of its ES modules: what a component there imports */
	const extensions = new Map<string, string>();
	const folder = (output: OutputTarget) => resolve(output.dir ?? out);
	return {
		name: '@ogygia/tsdown-plugin-svelte',
		async buildStart(this: EmitContext) {
			const pre = options.preprocess ?? (await default_preprocess());
			for (const file of globSync('**/*.{svelte,css}', { cwd: src })) {
				const abs = join(src, file);
				const fileName = slash_relative(src, abs);
				let source = readFileSync(abs, 'utf8');
				if (abs.endsWith('.svelte')) {
					({ code: source } = await preprocess(source, pre, { filename: abs }));
					source = strip_markup_ts(source, abs);
					components.set(fileName, source);
					source = js_specifiers(source);
				}
				this.emitFile({ type: 'asset', fileName, source });
			}
		},
		generateBundle(output: OutputTarget, bundle: Record<string, OutputFile>) {
			if (output.format !== 'es') return;
			const extension = built_extension(Object.values(bundle));
			if (extension === undefined) return;
			extensions.set(folder(output), extension);
			for (const [fileName, source] of components) {
				const asset = bundle[fileName];
				if (asset?.type === 'asset') asset.source = built_specifiers(source, extension);
			}
		},
		async writeBundle(output: OutputTarget, bundle: Record<string, OutputFile>) {
			const dir = folder(output);
			const extension = extensions.get(dir);
			if (output.format !== 'es' && extension !== undefined)
				for (const [fileName, source] of components)
					if (fileName in bundle)
						writeFileSync(join(dir, fileName), built_specifiers(source, extension));
			if (options.dts === false) return;
			const { emitDts } = await import('svelte2tsx');
			const all_types = join(root, '.svelte-dts');
			rmSync(all_types, { recursive: true, force: true });
			const scratch = write_types_config(root, src, named_config);
			try {
				await emitDts({
					libRoot: src,
					declarationDir: all_types,
					svelteShimsPath: fileURLToPath(import.meta.resolve('svelte2tsx/svelte-shims-v4.d.ts')),
					...(scratch === undefined ? {} : { tsconfig: DTS_TSCONFIG })
				});
				for (const file of globSync('**/*.svelte', { cwd: src })) {
					const rel = `${slash_relative(src, join(src, file))}.d.ts`;
					const from = join(all_types, rel);
					if (!existsSync(from)) continue;
					const to = join(out, rel);
					mkdirSync(dirname(to), { recursive: true });
					writeFileSync(
						to,
						built_specifiers(readFileSync(from, 'utf8'), extensions.get(dir) ?? '.js')
					);
				}
			} finally {
				rmSync(all_types, { recursive: true, force: true });
				if (scratch !== undefined) rmSync(scratch, { force: true });
			}
		}
	};
}

export default svelte;
