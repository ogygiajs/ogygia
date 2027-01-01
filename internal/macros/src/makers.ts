/**
 * The makers of `@ogygia/machine` whose options the build reads: each one's checks, and its
 * unchecked half. The options pass checks their calls; the resolver counts a const passed to one
 * as read by the build, not changed.
 *
 * @packageDocumentation
 */
import {
	checkCache,
	checkFlights,
	checkPlainFlights,
	checkPlainQueue,
	checkQueue,
	checkSay,
	policy
} from '@ogygia/machine';

/** Where the makers and their unchecked halves live. */
export const RUNTIME = '@ogygia/machine';

/** The makers whose options the build checks, by their name in `@ogygia/machine`. */
export const MAKERS: ReadonlyMap<string, { check: (o: never) => void; trusted: string | null }> =
	new Map<string, { check: (o: never) => void; trusted: string | null }>([
		['flights', { check: (o: never) => checkFlights(o), trusted: 'trustedFlights' }],
		['flights.keyed', { check: (o: never) => checkFlights(o, true), trusted: 'trustedFlights' }],
		['cache', { check: (o: never) => checkCache(o), trusted: 'trustedCache' }],
		['queue', { check: (o: never) => checkQueue(o), trusted: 'trustedQueue' }],
		['say', { check: (o: never) => checkSay(o), trusted: 'trustedSay' }],
		['policy', { check: (o: never) => void policy(o), trusted: null }],
		['plainFlights', { check: (o: never) => checkPlainFlights(o), trusted: 'trustedPlainFlights' }],
		[
			'plainFlights.keyed',
			{ check: (o: never) => checkPlainFlights(o, true), trusted: 'trustedPlainFlights' }
		],
		['passQueue', { check: (o: never) => checkQueue(o), trusted: 'trustedPassQueue' }],
		['plainQueue', { check: (o: never) => checkPlainQueue(o), trusted: 'trustedPlainQueue' }],
		['lru', { check: (o: never) => checkCache(o), trusted: 'trustedLru' }]
	]);
