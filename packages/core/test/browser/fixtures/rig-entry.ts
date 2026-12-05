import { rig_called, rig_gate } from './rig-hooks.ts';

const name = [...new URL(import.meta.url).searchParams.keys()].filter((k) => k !== 'import');
await rig_gate(name.join('&')).promise;
rig_called('module');
export { default } from './RigProbe.svelte';
