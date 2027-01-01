/**
 * The macros as a Vite / rolldown / tsdown plugin: compiles a file's macros before anything else
 * reads it. Svelte's files are never compiled (compilerkit's plugin refuses them).
 *
 * @packageDocumentation
 */
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { macroPlugin, notSource } from 'ogygia-internal-compilerkit';
import { compile, type CompileResult, type Mode } from './compile.ts';
import { MachineTypes } from './machine-types.ts';

export { MachineTypes };

/** The plugin's options. */
export interface MacroOptions {
	readonly mode?: Mode;
	/** The macros' runtime: a bare specifier, or an absolute file each compiled file imports
	 *  relatively. */
	readonly runtime: string;
	/** The reference implementation (reference mode): a specifier or an absolute file. */
	readonly reference?: string;
	/** Paths in build errors are relative to this folder. */
	readonly root?: string;
	/** Only files under these folders (absolute) are compiled. */
	readonly roots?: ReadonlyArray<string>;
	/** The package's types, read once per build: its tsconfig (absolute), or one shared reading
	 *  (`MachineTypes`). A package that defines `$machine` machines needs them. */
	readonly types?: string | MachineTypes;
}

/** An absolute target as a `./`-relative import from `file`; a bare specifier stays. */
export function specifier(file: string, target: string): string {
	if (!isAbsolute(target)) return target;
	const rel = relative(dirname(file), target).split(sep).join('/');
	return rel.startsWith('.') ? rel : `./${rel}`;
}

/** ogygia's macros over one package's own source (`<root>/src`), as its tsdown build runs them: the
 *  dist keeps the gates for each app's build to fold, and ships no check the build already made
 *  (an option bag read at build). `root`: the package's folder (its config's `import.meta.url`). */
export function package_macros(root: string | URL): ReturnType<typeof macroPlugin<CompileResult>> {
	return ogygia_macros(package_options(root));
}

/** The options a plugin package's own build (`package_macros`) runs the macros with. A package
 *  whose `src` defines `$machine` machines is read with its types (its `tsconfig.json`), so they
 *  compile as core's do; any other is read without, and its call sites keep their names. `root`:
 *  the package's folder. */
export function package_options(root: string | URL): MacroOptions {
	// (the folder as the bundler names its files: a symlinked folder, its real path)
	const dir = realpathSync(typeof root === 'string' ? root : fileURLToPath(root));
	const src = join(dir, 'src');
	return {
		mode: 'dev',
		runtime: src,
		root: dir,
		roots: [src],
		types: defines_machines(src) ? join(dir, 'tsconfig.json') : undefined
	};
}

const MACHINE_DEFINITION_RE = /\$machine</;

/** Whether a TypeScript file under `src` defines a `$machine` machine. */
function defines_machines(src: string): boolean {
	return readdirSync(src, { recursive: true, encoding: 'utf8' }).some(
		(f) =>
			f.endsWith('.ts') &&
			!f.endsWith('.d.ts') &&
			MACHINE_DEFINITION_RE.test(readFileSync(join(src, f), 'utf8'))
	);
}

/** Options whose types are read: one {@link MachineTypes} a whole build or tool shares, so each
 *  file it compiles uses the one TypeScript Program. */
export interface ReadOptions extends Omit<MacroOptions, 'types'> {
	readonly types?: MachineTypes;
}

/** `options` with its types read: a tsconfig path becomes the one {@link MachineTypes} every file
 *  shares (made lazily: nothing is read until a file needs it). */
export function read_options(options: MacroOptions): ReadOptions {
	return {
		...options,
		types: typeof options.types === 'string' ? new MachineTypes(options.types) : options.types
	};
}

/** One file compiled as a build with `options` compiles it, for a tool that reads files itself
 *  (Heisenbench's mirror); null when it has no macro. */
export function compile_file(
	options: ReadOptions,
	code: string,
	file: string
): CompileResult | null {
	return compile(code, relative(options.root ?? process.cwd(), file), {
		mode: options.mode ?? 'dev',
		runtime: specifier(file, options.runtime),
		path: file,
		reference: specifier(file, options.reference ?? options.runtime),
		types: options.types
	});
}

/** ogygia's macros, as a build plugin. */
export function ogygia_macros(
	options: MacroOptions
): ReturnType<typeof macroPlugin<CompileResult>> {
	const roots = options.roots?.map((r) => (r.endsWith(sep) ? r : r + sep));
	const read = read_options(options);
	return macroPlugin<CompileResult>({
		name: 'ogygia-macros',
		skip: (file) =>
			notSource(file) ||
			file === options.runtime ||
			(roots !== undefined && !roots.some((r) => file.startsWith(r))),
		compile: (code, file) => compile_file(read, code, file)
	});
}
