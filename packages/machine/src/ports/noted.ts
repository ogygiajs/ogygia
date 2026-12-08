import { realm } from './realm.ts';

/**
 * NOTED: a fact the code records for a simulated platform to read, as `fact` with its `detail` (a
 * render cut short: `render.cut`). The simulation writes it on the exchange being answered, so its
 * oracles read what happened instead of guessing it from which fault fired. Only a simulated
 * platform has `noted` (internal/sim); no real one does.
 *
 * A call site is behind its file's own rules constant, as `buggify` is, so a production build folds
 * it out:
 *
 *   if (RULES) noted.say('render.cut', why);
 */
export const say = (fact: string, detail: string): void => realm.noted?.(fact, detail);
