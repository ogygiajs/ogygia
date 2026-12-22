/**
 * `valkey(client, { prefix? })` and `valkeyBus(client, { name })` (§11.1, §15), from
 * `@ogygia/postrender/valkey`. The app passes its own client (ioredis or node-redis: both fit
 * {@link ValkeyLike}); ogygia takes no Redis dependency.
 */
import type { Scope } from '@ogygia/machine';
import type { Backend, Bus, PageEntry } from '../types.ts';
import { warn } from '../messages.ts';
import { redis_backend, type RunScript } from './redis.ts';

/** The client surface the backend needs: `eval`, as ioredis (`eval(script, numKeys, ...keys,
 *  ...args)`) or node-redis (`eval(script, { keys, arguments })`) takes it. */
export interface ValkeyLike {
	eval(script: string, ...args: unknown[]): Promise<unknown>;
}

/** node-redis takes one options object; ioredis takes the arguments in order. Told apart once, by
 *  node-redis's camelCase `sAdd`. */
export function valkey_runner(client: ValkeyLike): RunScript {
	const node_redis = typeof (client as { sAdd?: unknown }).sAdd === 'function';
	if (node_redis) return (script, keys, args) => client.eval(script, { keys, arguments: args });
	return (script, keys, args) => client.eval(script, keys.length, ...keys, ...args);
}

/** A backend on Valkey or Redis (one primary): strong, atomic, shared. */
export function valkey<E = PageEntry>(client: ValkeyLike, o: { prefix?: string } = {}): Backend<E> {
	return redis_backend<E>({
		name: 'valkey',
		run: valkey_runner(client),
		...(o.prefix === undefined ? {} : { prefix: o.prefix }),
		caps: {
			ttl: 'native',
			atomicCompare: true,
			consistency: 'strong',
			lagMs: 0,
			maxValueBytes: 512 * 1024 * 1024,
			shared: true
		}
	});
}

/** A subscriber connection: ioredis (`subscribe(channel)`, then `on('message', …)`) or node-redis
 *  (`subscribe(channel, listener)`). */
export interface ValkeySubscriber {
	subscribe(
		channel: string,
		listener?: (message: string, channel: string) => void
	): Promise<unknown>;
	unsubscribe?(channel: string): Promise<unknown>;
	on?(event: 'message', listener: (channel: string, message: string) => void): unknown;
	connect?(): Promise<unknown>;
	quit?(): Promise<unknown>;
}

/** A client that publishes, and makes a second connection for subscribing (a connection in
 *  subscribe mode can run nothing else). */
export interface ValkeyBusClient {
	publish(channel: string, message: string): Promise<unknown>;
	duplicate(): ValkeySubscriber;
}

/** The channel of one app's bus. */
export const bus_channel = (name: string): string => `og:bus:${name}`;

/** Tells every origin process of an eviction, over Valkey pub/sub (§15). */
export function valkeyBus(client: ValkeyBusClient, o: { name: string }): Bus {
	const channel = bus_channel(o.name);
	return {
		async publish(message) {
			await client.publish(channel, message);
		},
		subscribe(on, owner: Scope) {
			const sub = client.duplicate();
			const node_redis = typeof (sub as { sAdd?: unknown }).sAdd === 'function';
			const start = async (): Promise<void> => {
				if (node_redis) {
					await sub.connect?.();
					await sub.subscribe(channel, (message) => on(message));
					return;
				}
				sub.on?.('message', (ch, message) => {
					if (ch === channel) on(message);
				});
				await sub.subscribe(channel);
			};
			const started = start();
			started.catch((error) =>
				warn('postrender_store_failed', { backend: 'valkey bus', op: 'subscribe' }, error)
			);
			owner.defer(() => {
				// oxlint-disable-next-line ogygia/no-silent-failures -- unsubscribing a channel that is closing has nothing left to report
				void started
					.then(() => sub.unsubscribe?.(channel))
					.then(() => sub.quit?.())
					.catch(() => {
						// closing a subscriber that failed to start: nothing is left to close
					});
			});
		}
	};
}
