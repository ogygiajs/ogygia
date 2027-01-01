import { query } from '$app/server';
import { region } from 'ogygia';
import EnvReader from './EnvReader.svelte' with { wake: 'load' };

// A region a remote call renders, returned lazily (the spread drops the value's `then`), so the page
// carries its address and the island inside arrives in the remote's answer after the page.
export const env_region = query(async () => ({ ...region(EnvReader, { where: 'remote' }) }));
