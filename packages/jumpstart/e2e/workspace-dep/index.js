(globalThis.__jumpstart_e2e_ran ??= []).push('jumpstart-e2e-workspace-dep');

const locale = globalThis.__jumpstart_e2e_locale;
if (locale === undefined)
	throw new Error('jumpstart-e2e-workspace-dep: cannot format without the locale the hooks set');

export const greeting = `hello (${locale})`;
