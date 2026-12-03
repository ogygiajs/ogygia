// An island entry whose own code runs once its rig opens its gate (`rig_gate('<name>')`, by its
// query): the rig's module code then runs, and returns (the entry hands the rig's probe on) or
// throws (a broken module).
import { rig_called, rig_gate } from './rig-hooks.ts';

const name = [...new URL(import.meta.url).searchParams.keys()].filter((k) => k !== 'import');
await rig_gate(name.join('&')).promise;
rig_called('module');
export { default } from './RigProbe.svelte';
