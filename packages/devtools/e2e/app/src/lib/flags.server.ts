// The lab's flags (/dev-flag): one switch nobody is rolled into, and overrides, which only the dev
// server opens (`allow` defaults to dev): profiler-dev-open.spec.ts.
import { defineFlags, overrides } from '@ogygia/flags';

export const flags = defineFlags({ id: 'lab', adapters: [overrides({ cookie: false })] });

export const probe = flags.flag('probe', 0);
