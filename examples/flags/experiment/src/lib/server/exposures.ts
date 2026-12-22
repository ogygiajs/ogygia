/**
 * Where the instance's events go: an analytics pipeline in a real app. Here an in-memory list the
 * /exposures endpoint shows. A `track` adapter is handed batches; `idempotencyKey` names a batch,
 * so a retried batch is dropped the second time.
 */
import { defineAdapter, type FlagEvent } from '@ogygia/flags';

const received: FlagEvent[] = [];
const batches = new Set<string>();

export const sink = defineAdapter({
	name: 'sink',
	track: {
		batch: { max: 10, ms: 200 },
		async send(events, io) {
			if (batches.has(io.idempotencyKey)) return;
			batches.add(io.idempotencyKey);
			received.push(...events);
		}
	}
});

/** Every event the sink received, oldest first. */
export function events(): readonly FlagEvent[] {
	return received;
}
