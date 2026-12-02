import { sequence } from '@sveltejs/kit/hooks';
import { handle as ogygiaHandle } from 'ogygia/server';
import { hook, guard } from '$lib/hk/tables.ts';

export const handle = sequence(ogygiaHandle(), hook.handle, guard.handle);
