// The built app behind its real edge half, on this machine (`pnpm build && pnpm edge`).
// `emulate()` runs the edge half on an emulated CloudFront distribution, in front of origin behind real TLS
// that the CDN's client certificate proves, and answers the CDN's own API in this process. The
// edge listens on the port of `ORIGIN`, the app's public URL.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { emulate, TEST_EDGE_CERT } from '@ogygia/postrender/testing';
import { functions } from '../src/edge/functions.ts';

type Handler = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;

const site = new URL(process.env.ORIGIN ?? 'http://localhost:3163');
const server = emulate({
	profile: 'cloudfront',
	edge: functions(process.env.KVS_ARN ?? ''),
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
// From here on the CDN's API is answered in this process, so the app's setup (its config check)
// reaches it: the app is loaded after.
server.listen(Number(site.port));
const app: Promise<Handler> = import('../build/handler.js').then(
	(m: { handler: Handler }) => m.handler
);
