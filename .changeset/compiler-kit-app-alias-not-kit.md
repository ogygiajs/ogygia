---
'@ogygia/compiler': patch
---

A `$app` alias that points into a folder not named `@sveltejs/kit` now warns `kit_app_alias_not_kit`, once per folder, instead of silently reading the Kit the app root resolves.
