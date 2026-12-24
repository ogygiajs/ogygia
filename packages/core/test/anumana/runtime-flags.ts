/**
 * `ogygia:boot/runtime-flags` for the anumana models: every feature's path kept, like the dev
 * build and test/_stubs/boot.runtime-flags.ts, with the codec in the hydrate core. That stub's
 * on-use codec import reaches Svelte's server runtime, and with it `node:async_hooks`, which
 * anumana does not load.
 */
import { FEATURE_BITS, feature_word, type FeatureName } from '../../src/contract/features.ts';

export const HAS: number = feature_word(Object.keys(FEATURE_BITS) as FeatureName[]);
export const load_wire_codec: null = null;
