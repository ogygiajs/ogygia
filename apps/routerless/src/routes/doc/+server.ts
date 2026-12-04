import { document } from 'ogygia/server';
import { region } from 'ogygia';
import Doc from '$lib/Doc.svelte';

export const GET = () => document(region(Doc, {}));
