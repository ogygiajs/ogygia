// THE ONE DOOR FOR APP CODE (KIT-PUBLIC-ENV): every import the runtime starts that can reach the app's
// code goes through `kit_env.app_code` (runtime/kit-env-first.ts), which holds it while the open page's
// `env.js` is on its way. An import outside it would run Kit's `$app/env/public` with no env, for good.
// Each runtime file that starts an import is here, with how many it starts (an `import()`, or a call
// of one of the loaders) and how many calls of the door: a new one fails until it is placed. `why`: a
// file with no door needs none.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

const RUNTIME = fileURLToPath(new URL('../src/runtime/', import.meta.url));
const LOADERS: ReadonlySet<string> = new Set([
	'import_again',
	'import_file',
	'import_entry',
	'import_code'
]);

interface Sites {
	starts: number;
	door: number;
}
const SITES: Record<string, Sites & { why?: string }> = {
	'client-hooks.ts': { starts: 0, door: 1 },
	'core.ts': { starts: 6, door: 2 },
	'island-warm.ts': { starts: 2, door: 1 },
	'nav-handle.ts': { starts: 3, door: 1 },
	'router.ts': { starts: 2, door: 1 },
	'wire-classes.ts': { starts: 1, door: 1 },
	'wire-on-use.ts': { starts: 1, door: 1 },
	'code-origins.ts': { starts: 1, door: 0, why: 'the import every computed URL ends at' },
	'devalue-lane.ts': { starts: 2, door: 0, why: 'devalue, a library' },
	'entry-locations.ts': {
		starts: 2,
		door: 0,
		why: 'its callers hold it (core.ts load_island), and island code that calls it already runs'
	},
	'import-again.ts': { starts: 4, door: 0, why: 'what the others load with' },
	'interaction.ts': { starts: 2, door: 0, why: "the replay chunk, the runtime's own" },
	'kit-env-first.ts': { starts: 1, door: 0, why: 'env.js itself' },
	'kit-env.ts': { starts: 1, door: 0, why: "the messages chunk, the runtime's own" },
	'kit-page-thread.svelte.ts': {
		starts: 1,
		door: 0,
		why: "Kit's own page, whose env Kit loads: ogygia asks for none on it"
	}
};

function sites_of(file: string): Sites {
	const sites = { starts: 0, door: 0 };
	const visit = (n: ts.Node): void => {
		if (ts.isCallExpression(n)) {
			const f = n.expression;
			if (f.kind === ts.SyntaxKind.ImportKeyword) sites.starts++;
			else if (ts.isIdentifier(f) && LOADERS.has(f.text)) sites.starts++;
			else if (ts.isPropertyAccessExpression(f) && f.getText() === 'kit_env.app_code') sites.door++;
		}
		ts.forEachChild(n, visit);
	};
	const text = readFileSync(RUNTIME + file, 'utf8');
	visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true));
	return sites;
}

it('every import the runtime starts is held for the served env, or is not app code', () => {
	const found: typeof SITES = {};
	for (const file of readdirSync(RUNTIME)) {
		if (!file.endsWith('.ts')) continue;
		const sites = sites_of(file);
		const why = SITES[file]?.why;
		if (sites.starts + sites.door > 0) found[file] = { ...sites, ...(why ? { why } : {}) };
	}
	expect(found).toEqual(SITES);
});
