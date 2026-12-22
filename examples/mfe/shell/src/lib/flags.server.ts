/**
 * The shell's flags. The shell decides the csr arm (a sticky split on core's browser id, no
 * vendor to ask) and carries it, signed, into every cms hop (`vary` on the cms peer).
 */
import { defineFlags } from '@ogygia/flags';
import { csrFlags } from '@corp/contracts';

export const flags = defineFlags({ id: 'mfe', adapters: [] });

export const { csr } = csrFlags(flags.namespace('@corp/contracts'));
