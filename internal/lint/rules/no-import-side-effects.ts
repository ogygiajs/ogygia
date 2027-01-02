// ── ogygia/no-import-side-effects ─────────────────────────────────────────
// Modules have no import-time side effects (internal/notes/passage.md S5): kind registration is
// called inside the functions that need it, never at module scope, and a bare `import './x.js'` is
// tree-shaken, dropping whatever it installed. Refused in packages/<pkg>/src: a bare local import
// (`import './x.js'`, no specifiers) and a top-level call statement (`setup();`, through
// parentheses, casts, an optional chain, `void`, `await` or a comma sequence).
//
// Sole existing sites are below, each by file and name with its reason. A Svelte component's
// instance script runs per component instance, not at module load, so its top-level calls are not
// read; its `<script module>` block and module files (including .svelte.ts / .svelte.js rune
// modules) are. Bare local imports are read in components too, since they load with the component
// module. A site that must stay or is new says why on the line before:
// `// oxlint-disable-next-line ogygia/no-import-side-effects -- <why>`.

import { readFileSync } from 'node:fs';
import { ALL_SOURCE, type Context, type Node } from './shared.ts';

type Exemption = {
	file: string;
	imports?: ReadonlySet<string>;
	calls?: ReadonlySet<string>;
	reason: string;
};

/** Existing side-effect sites, each named with why it stays (kept so the rule does not edit source). */
const EXEMPTIONS: readonly Exemption[] = [
	{
		file: 'packages/config/src/sim.ts',
		calls: new Set(['fc.configureGlobal']),
		reason:
			'seeds every fast-check property run once at module load so a failing run replays from its seed'
	},
	{
		file: 'packages/content/src/site/search-worker.ts',
		calls: new Set(['self.postMessage']),
		reason: 'the search worker entry posts its up message once its listeners are installed'
	},
	{
		file: 'packages/core/src/hooks.ts',
		calls: new Set([
			'set_ref_names_reader',
			'set_ask_scope_opener',
			'set_seed_ask_reader',
			'set_page_recorder',
			'set_tail_reader',
			'set_measure_memo_reader',
			'configure_render_page',
			'set_kit_event_reader',
			'set_asset_request_reader',
			'set_dev_server',
			'set_render_page_port',
			'set_kit_page_reader',
			'SnippetRender.install',
			'set_late_scope_opener',
			'set_late_recorder',
			'set_late_taker',
			'set_current_request',
			'set_source_recorder',
			'set_page_route_config'
		]),
		reason:
			"core's server hooks module wires the registry readers, render-page port and snippet renderer once at load; hooks read these before any request"
	},
	{
		file: 'packages/core/src/Region.svelte',
		calls: new Set(['SnippetRender.install']),
		reason:
			"the component's module script installs the snippet renderer when the component module loads (same install as region.ts)"
	},
	{
		file: 'packages/core/src/region.ts',
		calls: new Set(['SnippetRender.install']),
		reason:
			'installs the snippet renderer when region.ts loads so held regions can render snippets without a call site'
	},
	{
		file: 'packages/core/src/runtime/boot-link.ts',
		calls: new Set(['provide_need']),
		reason: "registers the boot link's environment need at load so the split loader can fetch it"
	},
	{
		file: 'packages/core/src/runtime/router-nav.ts',
		calls: new Set(['arm_head_deny', 'install_remote_mutation_cache_bust']),
		reason:
			'arms the head deny hook and installs the remote-mutation cache bust once when the navigation runtime loads'
	},
	{
		file: 'packages/core/src/runtime/schedule.ts',
		calls: new Set(['watch_turns']),
		reason: "installs the turn checker on the runtime's turn watch at load"
	},
	{
		file: 'packages/core/src/server/read-trace.ts',
		calls: new Set(['set_open_reads', 'set_quiet_reads']),
		reason:
			'wires the read-trace AsyncLocalStorage readers into the read registry at load for every request'
	},
	{
		file: 'packages/devtools/src/profiler/async-io.ts',
		calls: new Set(['register_profiler_file']),
		reason:
			'registers this profiler module file at load so caller lookups skip profiler frames (frames.ts reads the call site)'
	},
	{
		file: 'packages/devtools/src/profiler/index.ts',
		calls: new Set(['register_profiler_file']),
		reason:
			'registers this profiler module file at load so caller lookups skip profiler frames (frames.ts reads the call site)'
	},
	{
		file: 'packages/devtools/src/profiler/net.ts',
		calls: new Set(['register_profiler_file']),
		reason:
			'registers this profiler module file at load so caller lookups skip profiler frames (frames.ts reads the call site)'
	},
	{
		file: 'packages/devtools/src/profiler/span.ts',
		calls: new Set(['register_profiler_file']),
		reason:
			'registers this profiler module file at load so caller lookups skip profiler frames (frames.ts reads the call site)'
	},
	{
		file: 'packages/devtools/src/profiler/ui/Shell.svelte',
		imports: new Set(['./profiler.css?inline']),
		reason:
			"the profiler shell imports its global stylesheet with `?inline` so Kit's dev style crawl skips it (test: e2e/profiler-dev-css.spec.ts › an app page whose graph reaches the profiler shell carries none of its global sheet)"
	},
	{
		file: 'packages/flags/src/browser.ts',
		calls: new Set(['guard']),
		reason:
			'the browser entry throws on load by design so importing the server package in a browser fails at once'
	},
	{
		file: 'packages/machine/src/define.ts',
		calls: new Set(['defining_host']),
		reason:
			'creates the process-shared definer host on load so every copy of the module shares one (globalThis symbol)'
	},
	{
		file: 'packages/tooling/src/e2e/run.ts',
		calls: new Set(['process.on', 'main().catch']),
		reason:
			'the e2e runner is a CLI entry script: it installs its SIGINT handler and starts main() at load'
	},
	{
		file: 'packages/tooling/src/e2e/tee.ts',
		calls: new Set(['sync_app', 'child.stdout.on', 'child.stderr.on', 'child.on']),
		reason:
			'the tee script is a CLI entry: it syncs the app, spawns the serve command and wires its output listeners at load'
	},
	{
		file: 'packages/tooling/src/vitest/trace-setup.ts',
		calls: new Set(['beforeEach']),
		reason:
			'the Vitest setup module registers the trace-on-failure hook at load (loaded as setupFiles)'
	}
];

/** `packages/<pkg>/src/...` without whatever working directory or temp root precedes it. */
function rel_file(file: string): string {
	const at = file.lastIndexOf('/packages/');
	if (at !== -1) return file.slice(at + 1);
	if (file.startsWith('packages/')) return file;
	return file;
}

function exempted(file: string, kind: 'imports' | 'calls', name: string): boolean {
	const rel = rel_file(file);
	return EXEMPTIONS.some(
		(entry) =>
			(rel === entry.file || rel.endsWith(`/${entry.file}`)) &&
			(kind === 'imports' ? entry.imports : entry.calls)?.has(name) === true
	);
}

const WRAPPERS: ReadonlySet<string> = new Set([
	'ParenthesizedExpression',
	'TSAsExpression',
	'TSSatisfiesExpression',
	'TSNonNullExpression',
	'TSTypeAssertion',
	'TSInstantiationExpression',
	'ChainExpression'
]);

function unwrap(node: Node | null | undefined): Node | null | undefined {
	let current = node;
	while (current && WRAPPERS.has(current.type)) current = current.expression as Node | undefined;
	return current;
}

/** The call a top-level expression statement makes, if it is one (through wrappers, `void`, `await`
 *  or a comma sequence); else null. */
function call_statement(node: Node): Node | null {
	if (node.type !== 'ExpressionStatement') return null;
	return direct_call(node.expression);
}

function direct_call(expression: Node | null | undefined): Node | null {
	const e = unwrap(expression);
	if (!e) return null;
	if (e.type === 'UnaryExpression' && e.operator === 'void') return direct_call(e.argument as Node);
	if (e.type === 'AwaitExpression') return direct_call(e.argument as Node);
	if (e.type === 'SequenceExpression') {
		for (const item of e.expressions as Node[]) {
			const call = direct_call(item);
			if (call) return call;
		}
		return null;
	}
	if (
		e.type === 'CallExpression' ||
		e.type === 'NewExpression' ||
		e.type === 'ImportExpression' ||
		e.type === 'TaggedTemplateExpression'
	)
		return e;
	return null;
}

/** A readable name for the callee of a call node: `setup`, `SnippetRender.install`,
 *  `child.stdout.on`, `main().catch`. */
function callee_label(callee: Node | null | undefined): string {
	const n = unwrap(callee);
	if (!n) return '';
	switch (n.type) {
		case 'Identifier':
			return (n as { name?: string }).name ?? '';
		case 'PrivateIdentifier':
			return `#${(n as { name?: string }).name ?? ''}`;
		case 'ThisExpression':
			return 'this';
		case 'Super':
			return 'super';
		case 'MemberExpression': {
			const object = unwrap(n.object as Node);
			const property = n.computed
				? ''
				: ((n.property as { name?: string } | undefined)?.name ?? '');
			if (property === '') return '?';
			if (object?.type === 'Identifier') return `${(object as { name?: string }).name}.${property}`;
			if (object?.type === 'ThisExpression') return `this.${property}`;
			if (object?.type === 'MemberExpression') {
				const owner = callee_label(object);
				return owner ? `${owner}.${property}` : property;
			}
			if (object?.type === 'CallExpression') {
				const owner = callee_label(object.callee as Node);
				return `${owner || 'call'}().${property}`;
			}
			return property;
		}
		case 'CallExpression': {
			const owner = callee_label(n.callee as Node);
			return `${owner || 'call'}()`;
		}
		default:
			return n.type;
	}
}

function call_label(call: Node): string {
	if (call.type === 'NewExpression') return `new ${callee_label(call.callee as Node)}`;
	if (call.type === 'TaggedTemplateExpression') return callee_label(call.tag as Node);
	if (call.type === 'ImportExpression') return 'import()';
	return callee_label(call.callee as Node);
}

const FILE_TEXT = new Map<string, string | null>();

/** Whether the current Program is a `<script module>` block of a `.svelte` component. */
function module_script(file: string, context: Context): boolean {
	const text = (context as Context & { sourceCode?: { text?: string } }).sourceCode?.text?.trim();
	if (!text) return false;
	let raw = FILE_TEXT.get(file);
	if (raw === undefined) {
		try {
			raw = readFileSync(file, 'utf8');
		} catch {
			raw = null;
		}
		FILE_TEXT.set(file, raw);
	}
	if (!raw) return false;
	let matches = 0;
	let all_module = true;
	for (const match of raw.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
		if ((match[2] ?? '').trim() !== text) continue;
		matches++;
		const attrs = match[1] ?? '';
		const is_module =
			/(?:^|\s)module(?:\s|=|$)/.test(attrs) || /(?:^|\s)context\s*=\s*(['"])module\1/.test(attrs);
		if (!is_module) all_module = false;
	}
	return matches > 0 && all_module;
}

const WAIVER = '// oxlint-disable-next-line ogygia/no-import-side-effects -- <why>';
const MESSAGE_IMPORT = `A bare local import runs for its side effect at module load and bundlers tree-shake it away: import a named export and call its initializer inside the function that needs it, or say why it stays on the line before: \`${WAIVER}\`.`;
const MESSAGE_CALL = `A top-level call runs when the module loads (an import-time side effect): move it inside the function that needs it, or say why it stays on the line before: \`${WAIVER}\`.`;

export const no_import_side_effects = {
	meta: {
		type: 'problem',
		docs: {
			description:
				'Package modules have no import-time side effects: no bare local imports, no top-level calls.'
		}
	},
	create(context: Context) {
		const file = (context.filename ?? context.getFilename?.() ?? '').replaceAll('\\', '/');
		if (!ALL_SOURCE.test(file) || file.endsWith('.d.ts')) return {};
		const report_import = (node: Node, source: string) => {
			if (exempted(file, 'imports', source)) return;
			context.report({ node, message: MESSAGE_IMPORT });
		};
		return {
			ImportDeclaration(node: Node) {
				if (node.importKind === 'type') return;
				const specifiers = node.specifiers as Node[] | undefined;
				if (specifiers && specifiers.length > 0) return;
				const source = (node.source as { value?: unknown } | undefined)?.value;
				if (typeof source !== 'string' || !source.startsWith('.')) return;
				report_import(node, source);
			},
			Program(program: Node) {
				// (a component's instance script runs per instance; only module scope has import-time calls)
				if (file.endsWith('.svelte') && !module_script(file, context)) return;
				for (const statement of program.body as Node[]) {
					const call = call_statement(statement);
					if (!call) continue;
					if (exempted(file, 'calls', call_label(call))) continue;
					context.report({ node: statement, message: MESSAGE_CALL });
				}
			}
		};
	}
};
