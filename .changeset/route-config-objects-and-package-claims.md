---
'@ogygia/compiler': minor
'@ogygia/core': minor
'@ogygia/postrender': minor
---

A Kit page's `export const config = { postrender: { … } }` now reaches postrender. Before, the build never read it, so every Kit page quietly followed the store's default.

- A claimed key of a route's `config` may hold an object or an array, written out in full: `{ keep: true, fresh: { ttl: 300 }, forms: ['document', 'data'] }`. A variable, a call or a spread anywhere inside still stops the build with `kit_config_not_literal`, which now names the exact part, such as `config.postrender.fresh.ttl`.
- A package with no Vite plugin claims its keys in its `package.json`: `"ogygia": { "routeConfig": ["<key>"] }`. The build reads it from the app's own dependencies. `@ogygia/postrender` claims `postrender` this way, so list it in your app's `dependencies`. A manifest whose `routeConfig` isn't a list of strings stops the build with `package_route_config_not_array`.
- A server half that reads a key on a Kit page that nothing claimed now gets a warning, `route_config_key_unclaimed`, once per key, instead of a silent `undefined`.

Migration: nothing to change. An app whose plugins claim no key, and whose dependencies declare none, builds the same output as before. A config value that used to build still builds and reads the same. If you see `route_config_key_unclaimed`, claim the key with `b.routeConfig(key)` in your plugin's `build`, or add the package that owns it to your app's dependencies.
