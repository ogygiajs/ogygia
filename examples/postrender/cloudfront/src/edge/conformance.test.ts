// The two CloudFront Functions held to the contract every edge half keeps, on the emulated
// distribution and its KeyValueStore, against a stand-in origin that grants through the CloudFront
// origin half (`pnpm test`).
import { memory } from '@ogygia/postrender';
import { cloudfront } from '@ogygia/postrender/cloudfront';
import { edgeConformance } from '@ogygia/postrender/testing';
import { functions } from './functions.ts';

const KVS_ARN = 'arn:aws:cloudfront::123456789012:key-value-store/emu';
const local = memory({ maxBytes: 1 << 20 });
const lease = { ...local, caps: { ...local.caps, shared: true, atomicCompare: true } };

edgeConformance({
	target: cloudfront({
		distributionId: 'E1',
		credentials: { accessKeyId: 'AKID', secretAccessKey: 'secret' },
		behaviors: ['*'],
		tagHeader: 'x-og-cache-tag',
		kvsArn: KVS_ARN,
		lease
	}),
	edge: functions(KVS_ARN),
	profile: 'cloudfront',
	app: 'blog'
});
