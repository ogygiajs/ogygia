// `ogygia/one-signed-hop` (./plugin.ts): federation signs a request to a peer only in peer_fetch
// (packages/federation/src/hop.ts), which never follows a redirect, so a signature cannot reach the
// redirect's target and be replayed to the peer (#2367). Every way to reach the signer is flagged
// outside it: an import under any name or path, a dynamic import's member, a destructured key, and
// a signed header written by hand. Linted for real: files in a temporary tree, the repository's
// plugin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OXLINT = path.join(ROOT, 'node_modules/.bin/oxlint');

/** The lines of `source`, as `rel` in a package tree, the rule reports. */
function reported(rel: string, source: string): number[] {
	const dir = mkdtempSync(path.join(tmpdir(), 'og-one-signed-hop-'));
	try {
		const file = path.join(dir, rel);
		mkdirSync(path.dirname(file), { recursive: true });
		writeFileSync(file, source);
		const config = path.join(dir, '.oxlintrc.json');
		writeFileSync(
			config,
			JSON.stringify({
				plugins: ['typescript'],
				jsPlugins: [path.join(ROOT, 'internal/lint/plugin.ts')],
				rules: { 'ogygia/one-signed-hop': 'error' }
			})
		);
		let out = '';
		try {
			out = execFileSync(OXLINT, ['-c', config, '--format', 'unix', file], {
				cwd: dir,
				encoding: 'utf8'
			});
		} catch (e) {
			out = String((e as { stdout?: string }).stdout ?? '');
		}
		return [
			...new Set([...out.matchAll(/:(\d+):\d+: .*one-signed-hop/g)].map((m) => Number(m[1])))
		];
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const SOURCE = `import { sign_headers } from './wire.ts';
import { sign_headers as sign } from '../wire.ts';
import * as fed from '@ogygia/federation';
const a = fed.sign_headers('k', 'GET', new URL('http://x'));
const { sign_headers: b } = await import('./index.ts');
const c = (await import('./wire.ts')).sign_headers;
const d = { 'x-og-sig': 's', 'X-OG-CAP': 'c' };
const e = \`x-og-user\`;
const trace = { 'x-og-trace': 't' };
const fine = peer_fetch(new URL('http://x'), { key: 'k', timeout: 1 });
const f = fed['sign_headers'];
const g = { [USER_HEADER_NAME]: 'u' };
headers.set(USER_HEADER_NAME, 'u');
headers.append(SIG_HEADER, 's');
headers.delete(USER_HEADER_NAME);
const h = headers.get(USER_HEADER_NAME);
`;

test('every way to sign a request by hand in federation source is flagged', () => {
	assert.deepEqual(
		reported('packages/federation/src/x/peer-call.ts', SOURCE),
		[1, 2, 4, 5, 6, 7, 8, 11, 12, 13, 14]
	);
});

test('a header constant read or removed (a received request’s own header) is not a signed request', () => {
	assert.deepEqual(
		reported(
			'packages/federation/src/serve.ts',
			dedent`
				fwd.headers.delete(USER_HEADER_NAME);
				const h = req.headers.get(USER_HEADER_NAME);
			`
		),
		[]
	);
});

test('hop.ts, the one send path, may sign', () => {
	assert.deepEqual(reported('packages/federation/src/hop.ts', SOURCE), [7, 8]);
});

test('wire.ts names the signed headers and makes the signature; index.ts re-exports it', () => {
	assert.deepEqual(reported('packages/federation/src/wire.ts', SOURCE), []);
	assert.deepEqual(reported('packages/federation/src/index.ts', SOURCE.split('\n')[0]!), []);
});

test('outside federation source nothing is flagged', () => {
	assert.deepEqual(reported('packages/router/src/x.ts', SOURCE), []);
	assert.deepEqual(reported('packages/federation/test/x.test.ts', SOURCE), []);
});
