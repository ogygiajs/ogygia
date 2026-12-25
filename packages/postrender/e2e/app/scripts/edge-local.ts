// The built app behind its real edge half, on this machine (`pnpm edge` after `pnpm build`):
// `emulate()` runs the Worker over an emulated Cloudflare zone, and origin behind real TLS that the
// zone's client certificate proves. The edge listens on the port of `ORIGIN`, the app's public URL.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { emulate, TEST_EDGE_CERT } from '@ogygia/postrender/testing';
import worker from '../src/edge/worker.ts';

type Handler = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;

const site = new URL(process.env.ORIGIN ?? 'http://localhost:3073');
const server = emulate({
	profile: 'cloudflare',
	edge: worker,
	origin: (req: IncomingMessage, res: ServerResponse, next: () => void) => {
		app.then(
			(handler) => handler(req, res, next),
			(error: unknown) => {
				console.error('edge-local: the app failed to load', error);
				res.statusCode = 500;
				res.end();
			}
		);
	},
	cert: TEST_EDGE_CERT
});
// The emulated zone answers its API in this process from here on, so the app's setup (its zone
// check) reaches it: the app is loaded after.
server.listen(Number(site.port));
const app: Promise<Handler> = import('../build/handler.js').then(
	(m: { handler: Handler }) => m.handler
);
