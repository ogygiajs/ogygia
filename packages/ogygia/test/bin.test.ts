import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { OGYGIA_ERRORS } from '../src/internal/messages.ts';

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
	version: string;
	bin: Record<string, string>;
	publishConfig: { bin: Record<string, string> };
};
const BINS: Readonly<Record<string, string>> = {
	'the source bin': fileURLToPath(new URL(`../${pkg.bin.ogygia}`, import.meta.url)),
	'the published bin': fileURLToPath(new URL(`../${pkg.publishConfig.bin.ogygia}`, import.meta.url))
};

function run(bin: string, args: string[]): { status: number | null; err: string; out: string } {
	const res = spawnSync(process.execPath, [bin, ...args], {
		cwd: os.tmpdir(),
		encoding: 'utf8',
		timeout: 20_000,
		env: { ...process.env, npm_config_offline: 'true' }
	});
	return { status: res.status, err: res.stderr, out: res.stdout };
}

function minor(version: string): number {
	const [major, min] = version.split('.').map(Number);
	return major * 1000 + min;
}

for (const [name, bin] of Object.entries(BINS)) {
	describe(`${name}: \`npx ogygia\` in 0.18`, () => {
		it('says the command was removed, with its code and page, and fails', () => {
			const res = run(bin, ['init', '--markdown']);
			assert.equal(res.status, 1);
			assert.equal(res.out, '');
			assert.match(res.err, /^\[ogygia\] /);
			assert.match(res.err, /`ogygia init` was removed in 0\.18/);
			assert.match(res.err, /node_modules\/ogygia\/skill\/SKILL\.md/);
			assert.ok(res.err.includes('https://ogygiajs.dev/e/command_removed?command=init'), res.err);
		});

		it('tells an app without ogygia to install it before copying the skill out of it', () => {
			const res = run(bin, ['init']);
			const install = res.err.search(/install `ogygia` in the app first/i);
			assert.ok(install !== -1, res.err);
			assert.ok(install < res.err.indexOf('cp node_modules/ogygia/skill/SKILL.md'), res.err);
		});

		it('says the same with no command at all', () => {
			const res = run(bin, []);
			assert.equal(res.status, 1);
			assert.match(res.err, /`ogygia` was removed in 0\.18/);
			assert.ok(res.err.trimEnd().endsWith('https://ogygiajs.dev/e/command_removed'), res.err);
		});

		it('names the MCP server too: `mcp` is gone with the rest', () => {
			const res = run(bin, ['mcp']);
			assert.equal(res.status, 1);
			assert.match(res.err, /`ogygia mcp` was removed in 0\.18/);
		});
	});
}

describe('the removed-command codes', () => {
	it('are gone with the bin in the release their `until` names', () => {
		for (const [code, entry] of Object.entries(OGYGIA_ERRORS)) {
			assert.ok(entry.until, `${code} names the release it is deleted in`);
			assert.ok(
				minor(pkg.version) < minor(`${entry.until}.0`),
				`${code} is past its release (${entry.until}): delete it, and the \`ogygia\` bin with it`
			);
		}
	});
});
