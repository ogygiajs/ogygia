import { createRequire } from 'node:module';
import type { JsRegion } from './scan.ts';
import { cache } from '@ogygia/machine';
import { warn } from '../messages.ts';

/**
 * An AST node as the compiler's passes read it: oxc's ESTree and Svelte's template AST, walked
 * generically and read by field name. Kept loose on purpose: the walkers index arbitrary fields
 * (`node[key]`), and some passes accept node shapes beyond oxc's (store.ts also matches Babel's
 * `StringLiteral` / `ObjectProperty`), which a precise ESTree union would rule out.
 */
export type AstNode = Record<
	string,
	// oxlint-disable-next-line typescript/no-explicit-any -- every pass reads fields by name across oxc's and Svelte's node shapes
	any
>;
type Node = AstNode;

export type Comment = { start: number; end: number };
/** A parse: `ok` exactly when there is a program. */
export type ParseResult =
	| { program: Node; ok: true; comments: Comment[] }
	| { program: null; ok: false; comments: Comment[] };

/** The raw oxc parse signature (`(id, code) → { program, errors, comments }`). */
export type RawParse = (
	id: string,
	code: string
) => { program?: Node; errors?: unknown[]; comments?: Comment[] };

let node_parse_sync: RawParse | undefined;
function raw_parse(id: string, code: string) {
	if (!node_parse_sync) {
		const require = createRequire(import.meta.url);
		// @why a bundler follows a literal require() specifier; a variable one keeps vite out of a bundle that never parses (test: test/oxc-parse.test.ts › a module that imports the parser without parsing never loads vite)
		const vite_spec = 'vite';
		node_parse_sync = (require(vite_spec) as { parseSync: RawParse }).parseSync;
	}
	return node_parse_sync(id, code);
}

/**
 * Parse `code` (named by `id`, whose extension picks the dialect) to an oxc/ESTree program. Never
 * throws: a syntax error (or a half-typed file mid-edit) yields `{ program: null, ok: false }`, and
 * callers fall back (scanner) or skip. Offsets on the returned nodes are exact against `code`.
 * `comments` carries trivia (block/line) with byte offsets — not present in the AST body.
 */
export function parse_module(code: string, id: string): ParseResult {
	try {
		const result = raw_parse(id, code) as {
			program?: Node;
			errors?: unknown[];
			comments?: Comment[];
		};
		if (!result.program || (result.errors && result.errors.length > 0))
			return { program: null, ok: false, comments: [] };
		return { program: result.program, ok: true, comments: result.comments ?? [] };
	} catch {
		return { program: null, ok: false, comments: [] };
	}
}

/** Parse one region of the module `id` ({@link og_js_regions}) in its own dialect: a module by its
 *  name, a markup script by its `lang`. */
export function parse_region(region: JsRegion, id: string): ParseResult {
	const file = id.split('?')[0]!;
	const parsed = parse_module(region.code, `${file}.${region.lang}`);
	if (!parsed.ok && region.code.includes('import.meta.og.')) {
		const said = `${file}\0${region.code}`;
		if (!unparsed_said.has(said)) {
			unparsed_said.set(said, true);
			warn('macro_script_unparsed', {
				file,
				dialect: region.lang === 'ts' ? 'TypeScript' : 'JavaScript'
			});
		}
	}
	return parsed;
}

const unparsed_said = cache<string, true>({ name: 'unparsed macro scripts said', max: 1_000 });

type Span = { start: number; end: number };
/** What a module imports and re-exports, as oxc's parse records it (offsets exact against the code). */
export interface ModuleRecord {
	readonly staticImports: ReadonlyArray<
		Span & {
			moduleRequest: Span & { value: string };
			entries: ReadonlyArray<{ isType: boolean }>;
		}
	>;
	readonly staticExports: ReadonlyArray<
		Span & {
			entries: ReadonlyArray<{ moduleRequest: (Span & { value: string }) | null; isType: boolean }>;
		}
	>;
	readonly dynamicImports: ReadonlyArray<Span & { moduleRequest: Span }>;
}

/** A script's parse as {@link module_record} hands it: the import record, and the program, which
 *  the parser builds only when it is read. */
export interface ModuleParse {
	readonly module: ModuleRecord;
	readonly program: Node;
}

/** The import record of the script `code` (named by `id`, whose extension picks the dialect), or
 *  null when it does not parse. */
export function module_record(code: string, id: string): ModuleParse | null {
	let result: ReturnType<RawParse> & { module?: ModuleRecord };
	try {
		result = raw_parse(id, code);
		// oxlint-disable-next-line ogygia/no-silent-failures -- null is "did not parse"; the caller reads the source another way
	} catch {
		return null;
	}
	if (!result.module || (result.errors && result.errors.length > 0)) return null;
	return result as ModuleParse;
}
