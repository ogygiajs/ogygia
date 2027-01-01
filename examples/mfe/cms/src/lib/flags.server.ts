/**
 * The CMS team's flags. Under the shell's hop, `carried()` answers the csr arm the shell signed
 * in; on the standalone door the cms decides it itself (the same sticky split, same vary name).
 */
import { carried, defineFlags, overrides } from '@ogygia/flags';
import { csrFlags } from '@corp/contracts';

export const flags = defineFlags({
	id: 'mfe',
	adapters: [
		// `?og-exp=@corp/contracts/csr-mode:static` forces an arm. Anyone may here (a demo); a real
		// app lets only its QA people (`allow`).
		overrides({ cookie: false, allow: () => true }),
		carried()
	]
});

export const { csr } = csrFlags(flags.namespace('@corp/contracts'));
