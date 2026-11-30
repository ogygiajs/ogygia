import { name } from './core.js';

(globalThis.__jumpstart_e2e_ran ??= []).push('jumpstart-e2e-load-log');

export function logged(of) {
	return `logged: ${name(of)}`;
}
