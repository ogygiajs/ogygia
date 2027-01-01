import type { KvOp } from '../types.ts';

/** CloudFront KeyValueStore limits (§22). */
export const KVS_STORE_BYTES: number = 5 * 1024 * 1024;
export const KVS_MAX_KEY_BYTES = 512;
export const KVS_MAX_VALUE_BYTES = 1024;
export const KVS_BATCH_KEYS = 50;
export const KVS_BATCH_BYTES: number = 3 * 1024 * 1024;

export interface KvsState {
	readonly etag: string;
	/** Bytes in the store (UNVERIFIED field name `TotalSizeInBytes`, §24.5). */
	readonly bytes: number;
}

/** A KVS op checked before batching (§9.6): key ≤ 512 B, value ≤ 1 KB. */
export function kv_op_fits(op: KvOp): boolean {
	const enc = new TextEncoder();
	const key = 'put' in op ? op.put : op.delete;
	if (enc.encode(key).length > KVS_MAX_KEY_BYTES) return false;
	return !('put' in op) || enc.encode(op.value).length <= KVS_MAX_VALUE_BYTES;
}
