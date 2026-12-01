# @ogygia/devtools

Devtools for [ogygia](https://ogygiajs.dev): the in-page dock (each region boxed on the page, its real JS cost, what crossed the wire, when each island woke) and the SSR profiler (why a server render is slow, at `/__profiler`).

## Install

```bash
pnpm add @ogygia/devtools
```

```ts
// vite.config.ts
import { sveltekit } from '@sveltejs/kit/vite';
import { ogygia } from 'ogygia/vite';
import { devtools } from '@ogygia/devtools/vite';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
	plugins: [ogygia(), devtools({ dock: mode !== 'production', profiler: true }), sveltekit()]
}));
```

- `dock` (default `true`): the dock. On the dev server a launcher shows on every page. In a build it stays hidden until a browser turns it on with `?og-devtools=on`. The example keeps it out of production builds.
- `profiler` (default off): `true` or its options. It's built to stay in production: every profiler route stays closed until you set `OGYGIA_PROFILER_SECRET` (16 bytes or more) and log in. Don't record on a deploy the public can reach until [#2307](https://github.com/ogygiajs/ogygia/issues/2307) is fixed; see [Production](https://ogygiajs.dev/docs/devtools/profiler/production).

Code for the profiler: `@ogygia/devtools/profiler` (`span`, `instrument`), `@ogygia/devtools/profiler/client` (`mark`), and stores at `@ogygia/devtools/profiler/storage/sqlite`, `/redis`, `/postgres`.

Docs: [@ogygia/devtools](https://ogygiajs.dev/docs/devtools/overview), with [the dock](https://ogygiajs.dev/docs/devtools/dock/overview) and [the profiler](https://ogygiajs.dev/docs/devtools/profiler/overview).
