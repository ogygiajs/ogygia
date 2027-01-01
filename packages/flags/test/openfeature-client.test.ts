// `openfeature(OpenFeature.getClient())` (§3.2) type-checks with no cast: the SDK's client adds and
// removes handlers whose details type is wider than the fields the adapter reads, so the adapter's
// handler takes `unknown` and narrows it.
import { expect, test } from 'vitest';
import { scope } from '@ogygia/machine';
import { openfeature } from '../src/openfeature.ts';

/** The server SDK's event names and handler types, as `@openfeature/core` declares them. */
type ServerProviderEvents = 'PROVIDER_READY' | 'PROVIDER_CONFIGURATION_CHANGED';
type CommonEventProps = {
	readonly message?: string;
	readonly metadata?: { [key: string]: string | boolean | number };
};
/** Per event: only the configuration-changed one names `flagsChanged`. */
type EventDetails = (CommonEventProps | (CommonEventProps & { readonly flagsChanged?: string[] })) &
	Record<string, unknown> & { readonly providerName: string };
// (the SDK writes `Promise<unknown> | unknown`, which is `unknown`)
type EventHandler = (eventDetails?: EventDetails) => unknown;

/** A client shaped as the SDK's `Client` is, for the slice the adapter uses. */
class SdkClient {
	readonly handlers = new Set<EventHandler>();
	async getBooleanDetails(_key: string, value: boolean) {
		return { value, flagKey: _key, flagMetadata: {} };
	}
	async getStringDetails(_key: string, value: string) {
		return { value, flagKey: _key, flagMetadata: {} };
	}
	addHandler<T extends ServerProviderEvents>(_event: T, handler: EventHandler): void {
		this.handlers.add(handler);
	}
	removeHandler(_event: ServerProviderEvents, handler: EventHandler): void {
		this.handlers.delete(handler);
	}
}

test("the SDK's client is an openfeature() client as it is, and its configuration-changed event names the flags", async () => {
	const client = new SdkClient();
	const a = openfeature(client, { changes: true }) as unknown as {
		changes: { watch(owner: ReturnType<typeof scope>): AsyncIterable<readonly string[]> };
	};
	const owner = scope();
	const it = a.changes.watch(owner)[Symbol.asyncIterator]();
	const next = it.next();
	for (const h of client.handlers) await h({ providerName: 'p', flagsChanged: ['hero'] });
	expect((await next).value).toEqual(['hero']);
	owner.close();
	expect(client.handlers.size).toBe(0);
});
