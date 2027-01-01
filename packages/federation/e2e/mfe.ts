// Worker fixture: the three examples/mfe apps as `vite dev` servers (the shell mounts cms, cms
// stitches dash), with throwaway ML-DSA-65 keys so the signature gate stays on. Boots once per worker,
// torn down after the last test. Dev mode by default: dev-only warnings ship stripped from a
// production island bundle. `OGYGIA_MFE_BUILD=1`: each app built (`vite build`, rules on) and served
// from its adapter-node build (`examples/mfe/serve.ts`), as production runs it. Dev turns every
// runtime feature on, so a feature a production build leaves out is only seen there (#909).
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { test as base } from '@playwright/test';
import { REPO as repo } from '@ogygia/tooling/e2e';

/** The apps run as production builds (see the header); a spec skips what only dev says. */
export const BUILT = process.env.OGYGIA_MFE_BUILD === '1';

/** Build each app as production does, rules on (a build failure fails the suite, with its log). */
function build_apps(apps: readonly App[]): void {
	for (const app of apps) {
		const r = spawnSync('pnpm', ['--filter', `mfe-${app}`, 'exec', 'vite', 'build'], {
			cwd: repo,
			env: { ...process.env, OGYGIA_RULES: '1' },
			encoding: 'utf8'
		});
		if (r.status !== 0)
			throw new Error(`mfe-${app}: vite build failed\n${(r.stdout + r.stderr).slice(-4000)}`);
	}
}

export const HOST = '127.0.0.1';
export const PORTS = { shell: 5190, dash: 5191, cms: 5192 } as const;
export type App = keyof typeof PORTS;
export const origin = (app: App) => `http://${HOST}:${PORTS[app]}`;

export interface MfeServers {
	origin: (app: App) => string;
	/** Captured stdout/stderr per app, for a failure report. */
	logs: Record<App, string[]>;
	/** The throwaway ML-DSA-65 keypairs, so a test can sign a hop/notice AS a given team. */
	keys: Record<App, { pub: string; priv: string }>;
}

const pair = () => {
	const { publicKey, privateKey } = generateKeyPairSync('ml-dsa-65');
	return {
		pub: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
		priv: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
	};
};

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function until_up(app: App, path: string, ms = 120_000) {
	const start = Date.now();
	while (Date.now() - start < ms) {
		try {
			const res = await fetch(origin(app) + path, { headers: { accept: 'text/html' } });
			if (res.ok) return true;
		} catch {
			/* not yet */
		}
		await sleep(500);
	}
	return false;
}

export const test = base.extend<Record<never, never>, { mfe: MfeServers }>({
	mfe: [
		// Playwright reads the destructured first argument to decide which fixtures to inject;
		// the mfe specs need this worker fixture to take none, so the empty pattern must stay.
		// oxlint-disable-next-line no-empty-pattern
		async ({}, use) => {
			const shell_keys = pair();
			const cms_keys = pair();
			const dash_keys = pair();
			// v2 federation: EVERY app both calls and answers, so all three publics + all three
			// origins reach each app; each app also holds its OWN private signing key.
			const common = {
				SHELL_PUBLIC_KEY: shell_keys.pub,
				CMS_PUBLIC_KEY: cms_keys.pub,
				DASH_PUBLIC_KEY: dash_keys.pub,
				SHELL_ORIGIN: origin('shell'),
				CMS_ORIGIN: origin('cms'),
				DASH_ORIGIN: origin('dash')
			};
			const keys: Record<App, { pub: string; priv: string }> = {
				shell: shell_keys,
				cms: cms_keys,
				dash: dash_keys
			};
			const env_for: Record<App, Record<string, string>> = {
				dash: { ORIGIN: origin('dash'), DASH_SIGNING_KEY: dash_keys.priv, ...common },
				cms: { ORIGIN: origin('cms'), CMS_SIGNING_KEY: cms_keys.priv, ...common },
				shell: { ORIGIN: origin('shell'), SHELL_SIGNING_KEY: shell_keys.priv, ...common }
			};
			const procs: Partial<Record<App, ChildProcess>> = {};
			const logs: Record<App, string[]> = { shell: [], dash: [], cms: [] };
			// detached = own process GROUP so teardown kills the real vite child (killing the pnpm
			// wrapper alone orphans vite on the port); `--host 127.0.0.1` pins IPv4.
			const apps = ['dash', 'cms', 'shell'] as const;
			if (BUILT) build_apps(apps);
			for (const app of apps) {
				const [cmd, args, cwd] = BUILT
					? ['node', ['serve.ts', app, String(PORTS[app])], `${repo}/examples/mfe`]
					: [
							'pnpm',
							[
								'--filter',
								`mfe-${app}`,
								'exec',
								'vite',
								'dev',
								'--port',
								String(PORTS[app]),
								'--host',
								HOST
							],
							repo
						];
				const p = spawn(cmd, args, {
					cwd,
					env: { ...process.env, ...env_for[app] },
					stdio: ['ignore', 'pipe', 'pipe'],
					detached: true
				});
				p.stdout?.on('data', (d) => logs[app].push(String(d)));
				p.stderr?.on('data', (d) => logs[app].push(String(d)));
				procs[app] = p;
			}
			const kill_all = () => {
				for (const p of Object.values(procs)) {
					if (!p?.pid) continue;
					try {
						process.kill(-p.pid, 'SIGTERM');
					} catch {
						/* already gone */
					}
				}
			};
			try {
				const up = await Promise.all([
					until_up('dash', '/'),
					until_up('cms', '/cms/'),
					until_up('shell', '/')
				]);
				if (!up.every(Boolean)) {
					const tails = (['shell', 'cms', 'dash'] as App[])
						.map((a) => `--- ${a} ---\n${logs[a].join('').split('\n').slice(-12).join('\n')}`)
						.join('\n');
					throw new Error(
						`mfe servers did not come up (dash/cms/shell = ${up.join('/')})\n${tails}`
					);
				}
				await use({ origin, logs, keys });
			} finally {
				kill_all();
			}
		},
		// (three production builds take longer than three dev servers)
		{ scope: 'worker', timeout: BUILT ? 600_000 : 240_000 }
	]
});

export { expect } from '@playwright/test';
