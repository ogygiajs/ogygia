import { createRun } from '@ogygia/machine';

/** A button's tick after a copy: `ticked` for 1.5 s, then `idle` again. A copy while ticked starts
 *  the time again (a new visit). The tick's look is set as a visit starts and undone as it ends. */
const tick_def = $machine<{ idle: {}; ticked: {} }>()({
	name: 'code copy tick',
	initial: 'idle',
	steps: { idle: ['ticked'], ticked: ['ticked', 'idle'] },
	after: { ticked: { ms: 1500, to: 'idle' } }
});

/** One button's tick: call it after each copy. It ends itself (the machine's own time), so it
 *  stays working when the chrome unmounts and the block it enhanced stays. */
export function ticker(show: () => void, hide: () => void): () => void {
	const tick = createRun(tick_def);
	return () => {
		tick.$go('ticked');
		show();
		tick.visit().defer(hide);
	};
}
