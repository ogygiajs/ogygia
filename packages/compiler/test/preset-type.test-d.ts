import type { OgygiaOptions, OgygiaPreset } from '../src/vite/options.ts';

const edge = { render: 'deferred', stitch: 'edge' } satisfies OgygiaPreset;
const serve = { render: 'deferred', stitch: 'serve' } satisfies OgygiaPreset;
const origin = { render: 'deferred', fetch: 'idle', stitch: true } satisfies OgygiaPreset;
const _options = { presets: { edge, serve, origin } } satisfies OgygiaOptions;

// @ts-expect-error `stitch` takes true, 'serve' or 'edge', as the build does
const _cdn = { render: 'deferred', stitch: 'cdn' } satisfies OgygiaPreset;
