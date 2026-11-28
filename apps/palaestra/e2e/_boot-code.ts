// A built app's boot, as text: what the leak gate's `strings` (./_programs.ts) are read in, for a real
// app's build (./plain-islands.spec.ts, ./kit3.spec.ts).
import fs from 'node:fs';
import path from 'node:path';

const RUNTIME_RE = /^og-runtime[.-][^/]*\.js$/;

/** The runtime file in `immutable` (an app's built `_app/immutable`), and every chunk it imports
 *  statically: what every page of the app downloads to boot. */
export function boot_code(immutable: string): string {
	const runtime = fs.readdirSync(immutable).find((f) => RUNTIME_RE.test(f));
	if (runtime === undefined) throw new Error(`no og-runtime file in ${immutable}`);
	const seen = new Set<string>();
	const walk = (file: string): void => {
		if (seen.has(file)) return;
		seen.add(file);
		const code = fs.readFileSync(file, 'utf8');
		for (const m of code.matchAll(/(?:import|from)\s*"(\.{1,2}\/[^"]+\.js)"/g))
			walk(path.resolve(path.dirname(file), m[1]));
	};
	walk(path.join(immutable, runtime));
	return [...seen].map((f) => fs.readFileSync(f, 'utf8')).join('\n');
}
