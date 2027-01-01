# @ogygia/federation

Fragment federation for [ogygia](https://ogygiajs.dev). Independent SvelteKit + ogygia apps combine into one page over HTTP, at render time. A peer's routes and widgets are region values you render with `<Region>`, and a whole app mounts under shell chrome. Every hop is ML-DSA-65-signed, and a publish on one team thaws the frozen pages of every team that baked its fragments.

Experimental: the API can still change.

## Install

Install it in every app that federates, shell and MFE alike. It builds on the server router.

```bash
pnpm add @ogygia/federation @ogygia/router
```

```ts
// vite.config.ts
import { ogygia } from 'ogygia/vite';
import { federation } from '@ogygia/federation/vite';

export default defineConfig({
	plugins: [ogygia(), federation(), sveltekit()]
});
```

## Use

```ts
// src/lib/federation.server.ts (imported by hooks.server.ts)
import { federate } from '@ogygia/federation';

export const { cms } = federate({
	name: 'shell',
	key: env.SHELL_SIGNING_KEY,
	peers: { cms: { origin: 'https://cms.internal', key: env.CMS_PUBLIC_KEY } }
});
```

Then `cms.page(path)` and `cms.widget(name, props)` are regions, and `mount(cms)` mounts the whole app in a route table. Make a key pair with `mintKeys('shell')` from `@ogygia/federation/tools`.

`@ogygia/federation/tools` sets up and checks federation from a Node script: `mintKeys(name)` mints a caller's signing pair, `probePeer(origin)` says whether a peer's page endpoint checks signatures and which widgets its catalog declares, and `widgetStubs(catalog, origin)` writes the typed stubs for those widgets.

```ts
import { probePeer, widgetStubs } from '@ogygia/federation/tools';

const peer = await probePeer('https://cms.example.com');
if (peer.pages === 'open') console.warn('its page endpoint serves unsigned requests');
if (peer.catalog) writeFileSync('src/lib/widgets.ts', widgetStubs(peer.catalog, peer.origin));
```

Docs: [@ogygia/federation](https://ogygiajs.dev/docs/federation/overview), with the full [Fragment federation](https://ogygiajs.dev/docs/federation/guide) guide.
