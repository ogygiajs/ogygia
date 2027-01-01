// The e2e fixture's remote image host runs in the process that loads the fixture's config: a build
// fetches from the host it serves itself, so a build busy with its own work answers its own fetches
// late. The fixture's `remote.timeout` is a hang guard against that, not a budget (#3271).
import { expect, test } from 'vitest';
import { REMOTE_ORIGIN, REMOTE_TIMEOUT, serve_remote_host } from '../e2e/app/remote-host.ts';
import { fetch_image, web_get } from '../src/remote-fetch.ts';
import { RemoteHosts } from '../src/remote-hosts.ts';

/** How long the serving process is busy: longer than a fixed budget the fixture had. */
const BUSY_MS = 4_000;

function busy(ms: number): void {
	const until = performance.now() + ms;
	while (performance.now() < until);
}

test('a fetch from the fixture’s remote host lands while the process serving it is busy for four seconds, as a build serving its own host is (#3271)', async () => {
	const server = await serve_remote_host();
	try {
		const got = fetch_image({
			url: new URL('/moved/field.jpg', REMOTE_ORIGIN),
			hosts: new RemoteHosts([REMOTE_ORIGIN]),
			limits: { maxBytes: 20_000_000, timeout: REMOTE_TIMEOUT },
			get: web_get
		});
		busy(BUSY_MS);
		expect((await got)?.ext).toBe('jpg');
	} finally {
		server?.closeAllConnections();
		server?.close();
	}
});
