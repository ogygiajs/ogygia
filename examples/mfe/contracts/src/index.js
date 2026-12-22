/**
 * @corp/contracts — the shared vocabulary between teams. A few lines per concept;
 * each app compiles its own copy. The truly shared thing is the NAME + the shape.
 * Cart belongs to the dash team; changing a shape here is a reviewed version bump.
 */
import { SharedState } from '@ogygia/federation/shared';

export const cart = new SharedState('corp.cart', { items: [] });

/** The boss's question, as a contract: does full hydration beat islands? The SHELL decides
 *  (a sticky 50/50 split), the arm rides the signed hop, every team renders the same world.
 *  A factory over a flags `Declarer`, not an instance: each app calls it on
 *  `flags.namespace('@corp/contracts')`, so both sides name the same vary. `static` is control,
 *  `hydrated` gets half. (Types: index.d.ts.) */
export const csrFlags = (d) => ({ csr: d.flag('csr-mode', { static: 50, hydrated: 50 }) });
