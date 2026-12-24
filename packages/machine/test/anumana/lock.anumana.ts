/**
 * Lock (was internal/formal/designs/Lock.tla) on the real `lock()`: take, seize, acquire with a
 * signal the check aborts, and free with any token handed out, in every order.
 */
import { defineModel, defineSpec, end, ref, wait, waiting, type Ref } from 'anumana';
import { lock } from '../../src/lock.ts';

interface S {
	/** The key of the token that holds it; 0 while free. */
	holder: number;
	minted: number;
}

/** A new token holds the lock. */
function hand(s: S): Ref<'token'> {
	s.holder = ++s.minted;
	return ref('token', s.holder);
}

/** What `lock()` promises: one holder, waiters served in the order they asked, a stale free refused. */
export const LockSpec = defineSpec({
	of: lock,
	state: { holder: 0, minted: 0 } as S,
	actions: {
		held: (s: S) => s.holder !== 0,
		take: (s: S) => (s.holder === 0 ? hand(s) : null),
		seize: (s: S) => hand(s),
		*acquire(s: S, _signal: AbortSignal) {
			if (s.holder === 0) return hand(s);
			yield wait('in line');
		},
		free(s: S, t: Ref<'token'>) {
			if (t.key !== s.holder) return false;
			const next = waiting('in line')[0];
			if (next) end(next, hand(s));
			else s.holder = 0;
			return true;
		}
	},
	eventually: { 'every waiter is served': () => waiting('in line').length === 0 },
	owed: { free: (s: S) => s.holder !== 0 },
	reaches: {
		'a waiter is handed the lock by a free': (s, _was, step) =>
			step.name === 'free' && step.result === true && s.holder !== 0,
		'a token that went stale is freed': (_s, _was, step) =>
			step.name === 'free' && step.result === false
	}
});

export default defineModel({ spec: LockSpec, create: () => lock(), limits: { steps: 6 } });
