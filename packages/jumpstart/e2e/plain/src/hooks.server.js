import { handle as ogygiaHandle } from 'ogygia/server';

(globalThis.__jumpstart_e2e_ran ??= []).push('hooks.server');
globalThis.__jumpstart_e2e_locale = 'en';

export const handle = ogygiaHandle();
