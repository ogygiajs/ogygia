// The watch helper never waits out its limit on a build that already failed or stopped.
import os from 'node:os';
import { afterEach, expect, test } from 'vitest';
import { Kit3Watch } from './kit3-app.ts';

let watch: Kit3Watch | null = null;

afterEach(() => watch?.stop());

function running(code: string): Kit3Watch {
	return (watch = new Kit3Watch(os.tmpdir(), ['-e', code]));
}

test('a watch that says it failed, and stays up, rejects at once', async () => {
	const w = running('console.log("Error: Prerendering failed"); setInterval(() => {}, 1000)');
	await expect(w.until(() => false)).rejects.toThrow('the watch build failed');
});

test('a watch that stopped before it was asked for rejects at once', async () => {
	const w = running('console.log("ready")');
	await expect(w.until(() => false)).rejects.toThrow('the watch build stopped');
	await expect(w.until(() => false)).rejects.toThrow('the watch build stopped');
});

test('a watch that says nothing rejects after its limit', async () => {
	const w = running('setInterval(() => {}, 1000)');
	await expect(
		w.until(
			() => false,
			() => false,
			50
		)
	).rejects.toThrow('said nothing more');
});

test('stop waits for the watch to exit', async () => {
	const w = running(
		'process.on("SIGTERM", () => setTimeout(() => { console.log("bye"); process.exit(0) }, 100)); console.log("up"); setInterval(() => {}, 1000)'
	);
	await w.until(() => w.log.includes('up'));
	await w.stop();
	expect(w.log).toContain('bye');
});
