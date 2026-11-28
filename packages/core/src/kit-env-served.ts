/** The server's ask, on a prerendered page, for the deployed server's public env (KIT-PUBLIC-ENV): a
 *  script whose text is the build that asks (`kit_env_build`) and that holds no value, marked as
 *  every side channel is (RESPONSE-MARK). */
export const KIT_ENV_SERVED_TYPE = 'application/ogygia-env-served';

/** What one build's env module and its runtime tell each other: the served env, whether the module
 *  ran with an env (`read`), and that its absence was said. */
export interface KitEnvSlot {
	env?: Record<string, unknown>;
	read?: boolean;
	said?: boolean;
}

/** The document's {@link KitEnvSlot}s, by build: a federated peer's module and reader are its own
 *  build's, so they never meet the host's. */
export const KIT_ENV_SLOTS: symbol = Symbol.for('ogygia.kit-env');

/** `build`'s slot, made on the first ask (runtime/kit-env.ts spells it again: it imports no module of
 *  the boot's). */
export function kit_env_slot(build: string): KitEnvSlot {
	const page = globalThis as unknown as Record<symbol, Record<string, KitEnvSlot> | undefined>;
	return ((page[KIT_ENV_SLOTS] ??= {})[build] ??= {});
}
