// The type harness's imports: the package's own public types and values, and stubs for what the
// spec's examples import from core, Kit and a schema library.
import type { Handle as KitHandle, RequestEvent as KitEvent } from '@sveltejs/kit';
import type { StandardSchemaV1 } from '../../src/index.ts';

export * from '../../src/index.ts';
export * from '../../src/pure.ts';
export * from '../../src/testing.ts';
export { READ, type Readable } from '@ogygia/core/server';

declare global {
	namespace App {
		interface Locals {
			user?: { id: string; roles?: string[]; plan?: 'free' | 'pro' | 'enterprise' };
		}
	}
}

export type RequestEvent = KitEvent;
export type Handle = KitHandle;
declare const s: <O>() => StandardSchemaV1<unknown, O>;
export const v = {
	array: <O>(_x: StandardSchemaV1<unknown, O>) => s<O[]>(),
	string: () => s<string>(),
	number: () => s<number>(),
	length: (_n: number) => s<string>(),
	pipe: <O>(a: StandardSchemaV1<unknown, O>, ..._r: unknown[]) => a,
	optional: <O>(_x: StandardSchemaV1<unknown, O>) => s<O | undefined>(),
	picklist: <const P extends readonly string[]>(_p: P) => s<P[number]>(),
	object: <O>(_o: { [K in keyof O]: StandardSchemaV1<unknown, O[K]> }) => s<O>()
};
export declare const STALE: unique symbol;
export interface Flights<K, R> extends Disposable {
	get(key: K, o?: { signal?: AbortSignal }): Promise<R | typeof STALE>;
}
export declare function flights<K, R>(o: {
	run: (key: K) => Promise<R>;
	keep?: number;
}): Flights<K, R>;
export { handle, type Visitor, type VisitorEvent } from '@ogygia/core/server';
export type { PostrenderPlugin } from '@ogygia/core/plugin';
