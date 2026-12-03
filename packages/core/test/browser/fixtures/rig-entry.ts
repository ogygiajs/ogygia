// An island entry that evaluates once its rig opens its gate (`rig_gate('<name>')`, by its query):
// `ok` hands the rig's probe on, `broken` throws as the module evaluates.
import { rig_gate } from './rig-hooks.ts';

const name = [...new URL(import.meta.url).searchParams.keys()].filter((k) => k !== 'import');
if ((await rig_gate(name.join('&')).promise) === 'broken')
	throw new Error(`the module ${name.join('&')} is broken`);
export { default } from './RigProbe.svelte';
