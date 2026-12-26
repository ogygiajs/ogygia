// The testing engine's bundle (dist/engine.js): one script a test injects before the page loads,
// with every import bundled in. scripts/engine-script.ts writes it in every build; its tests build
// it from a file of their own.
import { build } from 'rolldown';
import { strip_marks } from '@ogygia/config/tsdown';

/** The engine script built from `entry`, as one minified IIFE. */
export async function engine_bundle(entry: string): Promise<string> {
	const result = await build({
		input: entry,
		platform: 'browser',
		treeshake: true,
		write: false,
		// (machine and insights come in from their source: their marks are taken out here)
		plugins: [strip_marks()],
		// (no file of its own: the dock files the ledger leaves out by this URL are not on a test's page)
		transform: { define: { 'import.meta.url': '""' } },
		// (the banner runs before the bundled modules: the engine charges its own evaluation from it)
		output: {
			format: 'iife',
			codeSplitting: false,
			minify: true,
			banner: 'var __og_engine_t0=performance.now();'
		}
	});
	const [chunk] = result.output;
	if (result.output.length !== 1 || chunk.type !== 'chunk')
		throw new Error(`the engine script must be one file, got ${result.output.length}`);
	return chunk.code;
}
