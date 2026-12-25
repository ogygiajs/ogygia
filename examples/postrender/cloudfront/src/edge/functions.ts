// The distribution's two CloudFront Functions: the page store's edge half, one file each. A deploy
// script writes them out and publishes them; they read the nodes origin publishes to the
// KeyValueStore and hold no secret (origin mTLS proves the distribution to origin). `app` is the
// page store's `name`.
import { cloudfrontFunction } from '@ogygia/postrender/edge/cloudfront';

export const functions = (kvsArn: string): { request: string; response: string } => ({
	request: cloudfrontFunction({ event: 'viewer-request', app: 'blog', kvsArn }),
	response: cloudfrontFunction({ event: 'viewer-response', app: 'blog', kvsArn })
});
