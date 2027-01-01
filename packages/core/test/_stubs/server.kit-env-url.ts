// Test stub for `ogygia:server/kit-env-url` (the real one names where the app's Kit serves env.js, or
// null with no Kit). `set_kit_env_url` sets what it answers; null (no Kit) until a test sets one, so
// no region says it needs env.
let url: string | null = null;
export const kit_env_url = (): string | null => url;
export function set_kit_env_url(v: string | null) {
	url = v;
}
