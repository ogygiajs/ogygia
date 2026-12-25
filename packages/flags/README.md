# @ogygia/flags

Feature flags, experiments and data-driven assignments for [ogygia](https://ogygiajs.dev). Every
decision is made on the server. A read notes each member as a vary in the request's read set, so
stores and edges key pages by the variant, never by the visitor. Sticky assignments are recorded
once, at the answer, in one signed cookie (`og-a`). Exposures are counted at the view. The browser
gets plain values and no JavaScript.

```ts
// vite.config.ts
import { ogygia } from 'ogygia/vite';
import { flags } from '@ogygia/flags/vite';

export default { plugins: [ogygia(), flags() /* , sveltekit() */] };
```

```ts
// src/lib/server/flags.ts
import { defineFlags, overrides, carried, stored } from '@ogygia/flags';
import { env } from '$env/dynamic/private';

export const flags = defineFlags({
	id: 'main',
	adapters: [
		overrides({ secret: [env.FLAGS_SECRET] }),
		carried(),
		stored({ secret: [env.FLAGS_SECRET] })
	]
});

export const newSearch = flags.flag('new-search', 10, { sticky: true });
const home = flags.layer('home', { lanes: 100 });
export const hero = home.experiment('hero', { variants: { control: 50, bold: 50 }, lanes: [0, 40] });
```

```ts
// src/hooks.server.ts
import { handle as ogygia } from 'ogygia/server';
import { flags } from '$lib/server/flags';

export const handle = ogygia({ vary: { owners: [flags.owner] } });
```

```ts
// src/routes/+page.server.ts
import { flags, hero, newSearch } from '$lib/server/flags';

export const load = async (event) => {
	const { hero: h, newSearch: search } = await flags.read(event, { hero, newSearch });
	return { hero: h, search };
};
```

## What it gives

- **Members.** `flags.flag(name)` (a vendor decides, off by default), `flag(name, pct)` (a
  rollout), `flag(name, target)` (a function), `flag(name, weights, { rule })` (variants),
  `flags.experiment(name, spec)` (traffic, eligibility, schedule, metrics), `flags.layer(name)`
  (mutually exclusive lanes), `flags.namespace(ns)`, `flags.assignment(spec)` (a per-request member
  from data, such as a CMS test), `flag.withValue`, `flag.pick(map)` and `flag.force(variant)`.
- **One read.** `flags.read(event, members)` returns frozen values; `flags.decisions` returns each
  decision; `flags.explain` adds each decision's trail (QA and dev only).
- **Adapters** with capabilities: `decide`, `context`, `record`, `track`, `catalog`, `changes`.
  Built-ins: `overrides()`, `carried()`, `stored()`. `@ogygia/flags/openfeature` and
  `@ogygia/flags/ofrep` connect a vendor.
- **Pure decisions** an edge can make itself: `@ogygia/flags/pure` (`decidePure`, `readEntry`, and
  their source text).
- **Testing**: `@ogygia/flags/testing` (`testRequest`, `signedFor`, `fakeAdapter`,
  `adapterContract`, `checkCatalogs`, `checkSplit`, `splitOf`).

Every message prints with its page at `https://ogygiajs.dev/e/<code>`.

## License

MIT
