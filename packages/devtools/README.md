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
	plugins: [
		ogygia(),
		...(mode !== 'production' ? [devtools({ profiler: true })] : []),
		sveltekit()
	]
}));
```

- `dock` (default `true`): the dock. On the dev server a launcher shows on every page. In a build it stays hidden until a browser turns it on with `?og-devtools=on`.
- `profiler` (default off): `true` or its options. In a build, every profiler route stays closed until you set `OGYGIA_PROFILER_SECRET` (16 bytes or more) and log in. On the dev server it's open to anyone who can reach the server, so don't expose `vite dev --host` on a network you don't trust.

The `mode` check is the recommended default: devtools in dev and in builds for other modes (`vite build --mode staging`), and none in production builds. Keeping the profiler in a production build is an advanced option with known caveats until [#2307](https://github.com/ogygiajs/ogygia/issues/2307) is fixed; [Production](https://ogygiajs.dev/docs/devtools/profiler/production) explains both.

Code for the profiler: `@ogygia/devtools/profiler` (`span`, `instrument`, `tag`), `@ogygia/devtools/profiler/client` (`mark`), `@ogygia/devtools/profiler/storage` (`setProfilerStore`, `MemoryStore`, the `ProfilerStore` type), and stores at `@ogygia/devtools/profiler/storage/sqlite`, `/redis`, `/postgres`.

Profile a page from a Node script with `@ogygia/devtools/report`: `profilePage(url)` records it on the app's profiler and returns the report, and `profileDigest(report)` turns a report into the plain-text plan of what to fix first.

```ts
import { profileDigest, profilePage } from '@ogygia/devtools/report';

const report = await profilePage('http://localhost:4173/cart', { runs: 5 });
console.log(profileDigest(report));
```

Docs: [@ogygia/devtools](https://ogygiajs.dev/docs/devtools/overview), with [the dock](https://ogygiajs.dev/docs/devtools/dock/overview) and [the profiler](https://ogygiajs.dev/docs/devtools/profiler/overview).
