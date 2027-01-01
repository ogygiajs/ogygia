/**
 * Federation's keys for a simulated world: an ML-DSA-65 pair per app, made from the seed, so a
 * run's keys replay (the keys are the seed's; ML-DSA-65 signing is randomized per call). Encoded
 * as `mintKeys()` makes them: the private key PKCS#8 DER, the public SPKI DER, both base64.
 */
import { createPrivateKey, createPublicKey } from 'node:crypto';
import type { Rng } from './rng.ts';

/** PKCS#8 DER of an ML-DSA-65 private key, up to its 32 seed bytes. */
const PKCS8_ML_DSA_65 = Buffer.from('3034020100300b060960864801650304031204228020', 'hex');

/** An ML-DSA-65 pair drawn from `rng`. */
export function key_pair(rng: Rng): { pub: string; priv: string } {
	const seed = Buffer.from(Array.from({ length: 32 }, () => rng.int(256)));
	const der = Buffer.concat([PKCS8_ML_DSA_65, seed]);
	const key = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
	return {
		priv: der.toString('base64'),
		pub: createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64')
	};
}
