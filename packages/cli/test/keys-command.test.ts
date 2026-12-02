import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';

const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
let app: string | null = null;
afterEach(() => {
	if (app) rmSync(app, { recursive: true, force: true });
	app = null;
});

/** An app with `@ogygia/federation/tools` installed as `tools` (its module source), or none. */
function app_with(tools: string | null): string {
	app = mkdtempSync(join(tmpdir(), 'og-keys-'));
	writeFileSync(join(app, 'package.json'), '{"name":"app","private":true,"type":"module"}');
	if (tools != null) {
		const pkg = join(app, 'node_modules', '@ogygia', 'federation');
		mkdirSync(pkg, { recursive: true });
		writeFileSync(
			join(pkg, 'package.json'),
			JSON.stringify({
				name: '@ogygia/federation',
				type: 'module',
				exports: { './tools': './tools.js' }
			})
		);
		writeFileSync(join(pkg, 'tools.js'), tools);
	}
	return app;
}

const keys = (cwd: string) =>
	spawnSync(process.execPath, [CLI, 'keys', 'shell'], {
		cwd,
		env: { ...process.env, NODE_PATH: '', NO_COLOR: '1' },
		encoding: 'utf8'
	});

it("ogygia keys prints the app's own mintKeys env lines, and only them, on stdout", () => {
	const out = keys(
		app_with(
			'export const mintKeys = (n) => ({ name: n.toUpperCase(), env: `export ${n.toUpperCase()}_SIGNING_KEY=s\\n` });'
		)
	);
	expect(out.status).toBe(0);
	expect(out.stdout).toBe('export SHELL_SIGNING_KEY=s\n');
	expect(out.stderr).toContain('minted an Ed25519 pair for caller');
});

it('ogygia keys in an app without @ogygia/federation says to install it on stderr, never stdout', () => {
	const out = keys(app_with(null));
	expect(out.status).toBe(1);
	expect(out.stderr).toContain('`ogygia keys` needs @ogygia/federation in this app');
	expect(out.stdout).toBe('');
});

it('ogygia keys whose federation tools fail to load says why on stderr and exits 1', () => {
	const out = keys(app_with("throw new Error('tools broke');"));
	expect(out.status).toBe(1);
	expect(out.stderr).toContain('tools broke');
	expect(out.stdout).toBe('');
});
