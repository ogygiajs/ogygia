import { existsSync, globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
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

const contains = (dir: string, path: string) => {
	const from_dir = relative(dir, path);
	return !isAbsolute(from_dir) && slash_relative(dir, path).split('/')[0] !== '..';
};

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

function built_extension(files: Iterable<OutputFile>): string | undefined {
	for (const { type, name, fileName, facadeModuleId } of files) {
		if (type !== 'chunk' || !name || /\.d\.[cm]?ts$/.test(fileName)) continue;
		if (!facadeModuleId?.split('\\').join('/').endsWith(`/${name}.ts`)) continue;
		if (fileName.startsWith(`${name}.`)) return fileName.slice(name.length);
	}
	return undefined;
}

function nearest_config(src: string): string | undefined {
	for (let dir = src; ; dir = dirname(dir)) {
		const found = ['tsconfig.json', 'jsconfig.json']
			.map((name) => join(dir, name))
			.find((path) => existsSync(path));
		if (found !== undefined || dir === dirname(dir)) return found;
	}
}

function write_types_config(root: string, src: string, named: string): string | undefined {
	const base = existsSync(named) ? named : nearest_config(src);
	if (base === undefined)
		throw new Error(
			`@ogygia/tsdown-plugin-svelte: no tsconfig.json for the component types: ${named} does not exist, and no folder from ${src} up has a tsconfig.json or jsconfig.json. Add one to ${root}, or pass \`dts: false\` to ship no component types.`
		);
	if (base !== named && basename(base) === 'jsconfig.json') return undefined;
	const src_in_root = contains(root, src);
	const library_dir = src_in_root ? root : src;
	const base_dir = dirname(base);
	const named_in_package = base === named && src_in_root;
	const beside_base =
		!named_in_package && contains(library_dir, base_dir) && contains(base_dir, src);
	const scratch = join(beside_base ? base_dir : library_dir, DTS_TSCONFIG);
	const only_src = { include: [`${slash_relative(library_dir, src) || '.'}/**/*`], files: [] };
	writeFileSync(
		scratch,
		JSON.stringify({
			extends: `./${slash_relative(dirname(scratch), base)}`,
			compilerOptions: { isolatedDeclarations: false },
			...(named_in_package || beside_base ? {} : only_src)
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
	const components_naming_ts = new Map<string, string>();
	const es_extension_in = new Map<string, string>();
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
					components_naming_ts.set(fileName, source);
					source = js_specifiers(source);
				}
				this.emitFile({ type: 'asset', fileName, source });
			}
		},
		generateBundle(output: OutputTarget, bundle: Record<string, OutputFile>) {
			if (output.format !== 'es') return;
			const extension = built_extension(Object.values(bundle));
			if (extension === undefined) return;
			es_extension_in.set(folder(output), extension);
			for (const [fileName, source] of components_naming_ts) {
				const asset = bundle[fileName];
				if (asset?.type === 'asset') asset.source = built_specifiers(source, extension);
			}
		},
		async writeBundle(output: OutputTarget, bundle: Record<string, OutputFile>) {
			const dir = folder(output);
			const extension = es_extension_in.get(dir);
			if (output.format !== 'es' && extension !== undefined)
				for (const [fileName, source] of components_naming_ts)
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
						built_specifiers(readFileSync(from, 'utf8'), es_extension_in.get(dir) ?? '.js')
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
