# @ogygia/data-shake

## 0.20.0

### Patch Changes

- Updated dependencies [[`23d0a2f`](https://github.com/ogygiajs/ogygia/commit/23d0a2fd62f42981c8db8356c623dfac3b359837), [`afc58e0`](https://github.com/ogygiajs/ogygia/commit/afc58e0c1e9f645c5adad2e56a1410821ad39786), [`4a3725b`](https://github.com/ogygiajs/ogygia/commit/4a3725b4c6e4fcacecf86b98b03ffe8aaea257aa), [`6763482`](https://github.com/ogygiajs/ogygia/commit/67634821be66a5929ab666db4ac4361c38f42a67), [`88e1550`](https://github.com/ogygiajs/ogygia/commit/88e1550497a7100e60cf708ff8a4229a5c4d91b3), [`c1b4b63`](https://github.com/ogygiajs/ogygia/commit/c1b4b63c32ba12ea411417577a1c6041e9ba7f88), [`62bd77c`](https://github.com/ogygiajs/ogygia/commit/62bd77cdf09fda58d2a1ff16ba8eb2c6c3283578), [`d7e3edd`](https://github.com/ogygiajs/ogygia/commit/d7e3edddd3dc36905c3f5d1c53c1c9338ed4456b), [`88e1550`](https://github.com/ogygiajs/ogygia/commit/88e1550497a7100e60cf708ff8a4229a5c4d91b3), [`0a7f54e`](https://github.com/ogygiajs/ogygia/commit/0a7f54e241e874656f02197c527bb80a316e1c6a), [`d7e3edd`](https://github.com/ogygiajs/ogygia/commit/d7e3edddd3dc36905c3f5d1c53c1c9338ed4456b), [`e219263`](https://github.com/ogygiajs/ogygia/commit/e2192636ed29df15960bc3f5be3c87fabc3f5bc6), [`3ab456b`](https://github.com/ogygiajs/ogygia/commit/3ab456b4e43109171a2de61d877b34f8e07d29fb), [`6f7a85e`](https://github.com/ogygiajs/ogygia/commit/6f7a85ee9fca47fc73c2c64267b1bc4a23b74028), [`6f6e6d5`](https://github.com/ogygiajs/ogygia/commit/6f6e6d59ef871378fb7091beb398441ee7c21f1d)]:
  - @ogygia/compiler@0.20.0

## 0.19.4

### Patch Changes

- Updated dependencies []:
  - @ogygia/compiler@0.19.4

## 0.19.3

### Patch Changes

- Updated dependencies [[`9d9d1b6`](https://github.com/ogygiajs/ogygia/commit/9d9d1b6edb4d0a0468ca387ab9c9cc77b1bf4ae7)]:
  - @ogygia/compiler@0.19.3

## 0.19.2

### Patch Changes

- Updated dependencies [[`98c8f62`](https://github.com/ogygiajs/ogygia/commit/98c8f62028f1256487041374f734f9e64418d690), [`98c8f62`](https://github.com/ogygiajs/ogygia/commit/98c8f62028f1256487041374f734f9e64418d690)]:
  - @ogygia/compiler@0.19.2

## 0.19.1

### Patch Changes

- Updated dependencies []:
  - @ogygia/compiler@0.19.1

## 0.19.0

### Patch Changes

- [#2632](https://github.com/ogygiajs/ogygia/pull/2632) [`a467216`](https://github.com/ogygiajs/ogygia/commit/a46721608e088d5a7f0bbeea663458c3c128cbd8) Thanks [@PuruVJ](https://github.com/PuruVJ)! - An `import type` or `export type … from` a path that does not resolve no longer makes an island ship all of `page.data`; a type-only import never loads a module.
- Updated dependencies [[`6e4912b`](https://github.com/ogygiajs/ogygia/commit/6e4912ba55ec1dbd1af42b01d1ee3f7f071e57f1), [`e9234c4`](https://github.com/ogygiajs/ogygia/commit/e9234c453f4987360be4e52d6b98d9297bb1c1fb), [`6e4912b`](https://github.com/ogygiajs/ogygia/commit/6e4912ba55ec1dbd1af42b01d1ee3f7f071e57f1)]:
  - @ogygia/compiler@0.19.0

## 0.18.1

### Patch Changes

- Updated dependencies [[`316ba67`](https://github.com/ogygiajs/ogygia/commit/316ba6763657c1f1ba569033b6925fdf804ac41a)]:
  - @ogygia/compiler@0.18.1

## 0.18.0

### Minor Changes

- [#2319](https://github.com/ogygiajs/ogygia/pull/2319) [`d088ec9`](https://github.com/ogygiajs/ogygia/commit/d088ec98fdf72d6af20b853dc3412af1f267d56a) Thanks [@PuruVJ](https://github.com/PuruVJ)! - `@ogygia/data-shake` is now `@ogygia/datashake` and its plugin `dataShake()` is now `datashake()`, so update your dependency, import and plugin list.

### Patch Changes

- [#2494](https://github.com/ogygiajs/ogygia/pull/2494) [`941ce5b`](https://github.com/ogygiajs/ogygia/commit/941ce5b45f88615c6166ee121bd3930c45598929) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page helper four re-exports away is now followed, as the hop limit's message says, instead of shipping all of `page.data`.

- [#2387](https://github.com/ogygiajs/ogygia/pull/2387) [`0dab514`](https://github.com/ogygiajs/ogygia/commit/0dab514641c64d1a49f589babac350ab2212090e) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole whose server tree reads `page.params` or `page.route` but no `page.data` key now looks its page up, so it renders with its page's params and route instead of `{}` and `null`.

- [#2397](https://github.com/ogygiajs/ogygia/pull/2397) [`c9eaa89`](https://github.com/ogygiajs/ogygia/commit/c9eaa898cfa12d8a10bae8c8bb38335a8494d3f5) Thanks [@PuruVJ](https://github.com/PuruVJ)! - datashake reads `$app/state/index.js` and `$app/stores.js` as Kit's page modules.

- [#2510](https://github.com/ogygiajs/ogygia/pull/2510) [`a929d31`](https://github.com/ogygiajs/ogygia/commit/a929d3125ae319a87cf13260fe0eb00e633522cc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A helper whose module declares the same name inside a TypeScript namespace is read from the module's real export, not from the namespace's.

- [#2430](https://github.com/ogygiajs/ogygia/pull/2430) [`a4bcd8a`](https://github.com/ogygiajs/ogygia/commit/a4bcd8ad34db377f6e9a12cb046dcaaca02b42bf) Thanks [@PuruVJ](https://github.com/PuruVJ)! - With `datashake()`, a page read that a Svelte preprocessor adds to a component now counts, so its server region looks its page up instead of rendering without `page.data`.

- [#2260](https://github.com/ogygiajs/ogygia/pull/2260) [`3d5042c`](https://github.com/ogygiajs/ogygia/commit/3d5042cab346f65ec2c133c897cc805cffe2e60c) Thanks [@PuruVJ](https://github.com/PuruVJ)! - The README links to the package's own docs section, Datashake, in place of an API page anchor that didn't exist.

- [#2417](https://github.com/ogygiajs/ogygia/pull/2417) [`0604726`](https://github.com/ogygiajs/ogygia/commit/0604726b0f21569b557d9c24975faf726473ccbf) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A hole that reads `page.data` only in a server-only branch (`typeof window === 'undefined'`, `import.meta.env.SSR`) now keeps its page lookup instead of rendering without the page's data.

- [#2446](https://github.com/ogygiajs/ogygia/pull/2446) [`4c1f0f6`](https://github.com/ogygiajs/ogygia/commit/4c1f0f6877e8685c7afaddbed581261e1a91ecdb) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Datashake now tells the build which `page.data` keys each server region reads, so a lookup can skip a page load that cannot answer it.

- [#2510](https://github.com/ogygiajs/ogygia/pull/2510) [`a929d31`](https://github.com/ogygiajs/ogygia/commit/a929d3125ae319a87cf13260fe0eb00e633522cc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page helper followed through `export *` fan-outs counts every re-export toward the four-hop limit, reads each module once per hop count, and says "not found" for two modules that star-export each other.

- [#2510](https://github.com/ogygiajs/ogygia/pull/2510) [`a929d31`](https://github.com/ogygiajs/ogygia/commit/a929d3125ae319a87cf13260fe0eb00e633522cc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A helper behind `export *` reads all of `page.data` when the module exports that name itself, through `export * as`, or from two stars, instead of trusting the wrong module's reads.

- [#2510](https://github.com/ogygiajs/ogygia/pull/2510) [`a929d31`](https://github.com/ogygiajs/ogygia/commit/a929d3125ae319a87cf13260fe0eb00e633522cc) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A page helper beside an `export *` is no longer hidden by a same-named type: a type alias, interface, `declare`, type import, type-only re-export or namespace of types.

- [#2397](https://github.com/ogygiajs/ogygia/pull/2397) [`c9eaa89`](https://github.com/ogygiajs/ogygia/commit/c9eaa898cfa12d8a10bae8c8bb38335a8494d3f5) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A module whose `page.data` keys datashake pinned reads all of `page.data` when it also imports Kit's page state by another spelling, imports a module that does not resolve, or uses a computed `import()`.
- Updated dependencies [[`c9eaa89`](https://github.com/ogygiajs/ogygia/commit/c9eaa898cfa12d8a10bae8c8bb38335a8494d3f5), [`4a49071`](https://github.com/ogygiajs/ogygia/commit/4a49071d650855c363e8d0777553860b434d533e), [`4a49071`](https://github.com/ogygiajs/ogygia/commit/4a49071d650855c363e8d0777553860b434d533e), [`ab2a7eb`](https://github.com/ogygiajs/ogygia/commit/ab2a7eb6404353c932cf4ff0bde0870e5f2e0c62), [`13a0d0f`](https://github.com/ogygiajs/ogygia/commit/13a0d0f54b299d2435c4bcf0e2c18f00fa2fabda), [`13a0d0f`](https://github.com/ogygiajs/ogygia/commit/13a0d0f54b299d2435c4bcf0e2c18f00fa2fabda), [`13a0d0f`](https://github.com/ogygiajs/ogygia/commit/13a0d0f54b299d2435c4bcf0e2c18f00fa2fabda), [`4a49071`](https://github.com/ogygiajs/ogygia/commit/4a49071d650855c363e8d0777553860b434d533e), [`4a49071`](https://github.com/ogygiajs/ogygia/commit/4a49071d650855c363e8d0777553860b434d533e), [`4a49071`](https://github.com/ogygiajs/ogygia/commit/4a49071d650855c363e8d0777553860b434d533e), [`cbfcad8`](https://github.com/ogygiajs/ogygia/commit/cbfcad86fcdfb2151ad145f58077430a6d12a4f0), [`cbfcad8`](https://github.com/ogygiajs/ogygia/commit/cbfcad86fcdfb2151ad145f58077430a6d12a4f0), [`427c33e`](https://github.com/ogygiajs/ogygia/commit/427c33e3615421d0d7ab35b07c04abff01aa0683), [`4a49071`](https://github.com/ogygiajs/ogygia/commit/4a49071d650855c363e8d0777553860b434d533e), [`941ce5b`](https://github.com/ogygiajs/ogygia/commit/941ce5b45f88615c6166ee121bd3930c45598929), [`4a49071`](https://github.com/ogygiajs/ogygia/commit/4a49071d650855c363e8d0777553860b434d533e), [`c9eaa89`](https://github.com/ogygiajs/ogygia/commit/c9eaa898cfa12d8a10bae8c8bb38335a8494d3f5), [`c9eaa89`](https://github.com/ogygiajs/ogygia/commit/c9eaa898cfa12d8a10bae8c8bb38335a8494d3f5), [`c9eaa89`](https://github.com/ogygiajs/ogygia/commit/c9eaa898cfa12d8a10bae8c8bb38335a8494d3f5), [`c9eaa89`](https://github.com/ogygiajs/ogygia/commit/c9eaa898cfa12d8a10bae8c8bb38335a8494d3f5), [`4a49071`](https://github.com/ogygiajs/ogygia/commit/4a49071d650855c363e8d0777553860b434d533e), [`552a84f`](https://github.com/ogygiajs/ogygia/commit/552a84f0185a35c0813bc7c461e82255a3b60d80), [`0719a98`](https://github.com/ogygiajs/ogygia/commit/0719a98cbc21cd15d050f24a1175cc40042d5296), [`c9eaa89`](https://github.com/ogygiajs/ogygia/commit/c9eaa898cfa12d8a10bae8c8bb38335a8494d3f5), [`5aa91cc`](https://github.com/ogygiajs/ogygia/commit/5aa91cce844b44cb064e7cc59ed46ebc868489ef), [`5aa91cc`](https://github.com/ogygiajs/ogygia/commit/5aa91cce844b44cb064e7cc59ed46ebc868489ef), [`4bccae7`](https://github.com/ogygiajs/ogygia/commit/4bccae70b7db66bf447e0b1f92b2ec73e3c6aa40), [`4c1f0f6`](https://github.com/ogygiajs/ogygia/commit/4c1f0f6877e8685c7afaddbed581261e1a91ecdb), [`0dab514`](https://github.com/ogygiajs/ogygia/commit/0dab514641c64d1a49f589babac350ab2212090e), [`0b45173`](https://github.com/ogygiajs/ogygia/commit/0b45173bde615a2695293fc49b60828bdf46d6fc), [`a4bcd8a`](https://github.com/ogygiajs/ogygia/commit/a4bcd8ad34db377f6e9a12cb046dcaaca02b42bf), [`0dab514`](https://github.com/ogygiajs/ogygia/commit/0dab514641c64d1a49f589babac350ab2212090e), [`a4bcd8a`](https://github.com/ogygiajs/ogygia/commit/a4bcd8ad34db377f6e9a12cb046dcaaca02b42bf), [`d088ec9`](https://github.com/ogygiajs/ogygia/commit/d088ec98fdf72d6af20b853dc3412af1f267d56a), [`0604726`](https://github.com/ogygiajs/ogygia/commit/0604726b0f21569b557d9c24975faf726473ccbf), [`a97c43d`](https://github.com/ogygiajs/ogygia/commit/a97c43d75f14ddc8337338fc6ba796b915209669), [`5f4293f`](https://github.com/ogygiajs/ogygia/commit/5f4293f165d61b0ad3771281c14246eb1b9f6d98), [`5f4293f`](https://github.com/ogygiajs/ogygia/commit/5f4293f165d61b0ad3771281c14246eb1b9f6d98), [`a616a08`](https://github.com/ogygiajs/ogygia/commit/a616a08805fdf1ebcfc95225b877d8c2dfe79ddf), [`080f7a4`](https://github.com/ogygiajs/ogygia/commit/080f7a4c1273a58b65ca4d6c16fbc748d0988f7e), [`080f7a4`](https://github.com/ogygiajs/ogygia/commit/080f7a4c1273a58b65ca4d6c16fbc748d0988f7e)]:
  - @ogygia/compiler@0.18.0

## 0.17.1

### Patch Changes

- Updated dependencies []:
  - @ogygia/compiler@0.17.1

## 0.17.0

### Patch Changes

- Updated dependencies [[`dd05640`](https://github.com/ogygiajs/ogygia/commit/dd05640f971dbc2ce010f9b588369ac8df109d2e), [`dd05640`](https://github.com/ogygiajs/ogygia/commit/dd05640f971dbc2ce010f9b588369ac8df109d2e), [`081c5d8`](https://github.com/ogygiajs/ogygia/commit/081c5d80705728fe847bf1da0ae3be20dffa6787), [`c511a79`](https://github.com/ogygiajs/ogygia/commit/c511a7935fde0bc9e5fe9661ac4bcb96fd2eec0a), [`c511a79`](https://github.com/ogygiajs/ogygia/commit/c511a7935fde0bc9e5fe9661ac4bcb96fd2eec0a), [`081c5d8`](https://github.com/ogygiajs/ogygia/commit/081c5d80705728fe847bf1da0ae3be20dffa6787)]:
  - @ogygia/compiler@0.17.0

## 0.16.5

### Patch Changes

- Updated dependencies []:
  - @ogygia/compiler@0.16.5

## 0.16.4

### Patch Changes

- Updated dependencies []:
  - @ogygia/compiler@0.16.4

## 0.16.3

### Patch Changes

- Updated dependencies []:
  - @ogygia/compiler@0.16.3

## 0.16.2

### Patch Changes

- Updated dependencies []:
  - @ogygia/compiler@0.16.2

## 0.16.1

### Patch Changes

- Updated dependencies [[`dbd9fd9`](https://github.com/ogygiajs/ogygia/commit/dbd9fd973e28eb873102ab35919bd2c374e7bcda), [`87e6c94`](https://github.com/ogygiajs/ogygia/commit/87e6c94f8b2769fe31633553f3b223d428d39aa6), [`df5ae7b`](https://github.com/ogygiajs/ogygia/commit/df5ae7b96600f838216bf6a819103a340baa164b)]:
  - @ogygia/compiler@0.16.1

## 0.16.0

### Patch Changes

- Updated dependencies [[`c109084`](https://github.com/ogygiajs/ogygia/commit/c1090845d74defac73935634c65c90571a9aee44), [`c109084`](https://github.com/ogygiajs/ogygia/commit/c1090845d74defac73935634c65c90571a9aee44), [`0e044f2`](https://github.com/ogygiajs/ogygia/commit/0e044f2d9e57da362f29241b82cfb4422fb77716), [`0e044f2`](https://github.com/ogygiajs/ogygia/commit/0e044f2d9e57da362f29241b82cfb4422fb77716)]:
  - @ogygia/compiler@0.16.0

## 0.15.1

### Patch Changes

- Updated dependencies []:
  - @ogygia/compiler@0.15.1

## 0.15.0

### Patch Changes

- Updated dependencies [[`2d05423`](https://github.com/ogygiajs/ogygia/commit/2d05423ff383db7ac873fa5f3d25d30df7de9c56), [`594e3e9`](https://github.com/ogygiajs/ogygia/commit/594e3e93953e6ba7834611fd36b1430c4bf830d5), [`fc5a003`](https://github.com/ogygiajs/ogygia/commit/fc5a00371ad6e2ea954edaf9d5486774d4f03aab), [`9c12103`](https://github.com/ogygiajs/ogygia/commit/9c12103b2ba2a63328716420da98c71c62b1b386)]:
  - @ogygia/compiler@0.15.0

## 0.14.1

### Patch Changes

- [#2063](https://github.com/ogygiajs/ogygia/pull/2063) [`14670bf`](https://github.com/ogygiajs/ogygia/commit/14670bf76913887c1389a21b06c4e58293f84a78) Thanks [@PuruVJ](https://github.com/PuruVJ)! - A `page.data` read under `import.meta.env?.SSR ?? typeof window === 'undefined'` now counts as server-only, as a read under either test alone already did, so it no longer makes every region need the whole page.
- Updated dependencies [[`c56fc0f`](https://github.com/ogygiajs/ogygia/commit/c56fc0f734526f8a696526fb5a783b0c46b055f4), [`e75ded2`](https://github.com/ogygiajs/ogygia/commit/e75ded2e948e9627c5f3b6495a223d85fa7d794e), [`28791fc`](https://github.com/ogygiajs/ogygia/commit/28791fca8ae02910310ed4a97665141c841fb8f0), [`b4fc8d9`](https://github.com/ogygiajs/ogygia/commit/b4fc8d91421ade0385310f3d2d9704597b6424b7), [`d9f05e7`](https://github.com/ogygiajs/ogygia/commit/d9f05e73fe44f98cd109b3fe3657b9b454ee1af1), [`68a370f`](https://github.com/ogygiajs/ogygia/commit/68a370f8582cf159118a63d3b52c37d29698869e)]:
  - @ogygia/compiler@0.14.1

## 0.14.0

### Minor Changes

- [#1665](https://github.com/ogygiajs/ogygia/pull/1665) [`096de6c`](https://github.com/ogygiajs/ogygia/commit/096de6c511675e5555f3843860a042a28135246d) Thanks [@PuruVJ](https://github.com/PuruVJ)! - Breaking: shipping only the `page.data` your islands read is a plugin now, `dataShake()` from `@ogygia/data-shake/vite`, listed beside `ogygia()` (`plugins: [ogygia(), dataShake(), sveltekit()]`). Without it every island that reads the page gets all of `page.data`, and every server hole looks the page up.

### Patch Changes

- Updated dependencies [[`55e05d4`](https://github.com/ogygiajs/ogygia/commit/55e05d48c2f6f811c8d6ee1fbd8656d06d64c5d3), [`e1f6a87`](https://github.com/ogygiajs/ogygia/commit/e1f6a877ae8e7bb1110575100ad42aa94a977cce), [`13b7427`](https://github.com/ogygiajs/ogygia/commit/13b7427be47497aa55d43f1a54ebb97771659653), [`6c215fd`](https://github.com/ogygiajs/ogygia/commit/6c215fd5ea2efa958315b9cd5d9d5c31a6afd045), [`938f79f`](https://github.com/ogygiajs/ogygia/commit/938f79fc9c1b8010e64e3c9e1183838888c4c43e), [`49ff074`](https://github.com/ogygiajs/ogygia/commit/49ff074bc20128e9b7aadc5c98922dcecd136617), [`6cfab1a`](https://github.com/ogygiajs/ogygia/commit/6cfab1a3c29a2bcccd888a916ab666642ce98c36), [`cc1b757`](https://github.com/ogygiajs/ogygia/commit/cc1b7579eff4d684496f7d39607f640b3ffc0afa), [`cf4be5b`](https://github.com/ogygiajs/ogygia/commit/cf4be5bee4dfa30326d72350479aa924634ebb5a), [`1a475de`](https://github.com/ogygiajs/ogygia/commit/1a475ded9ab584daecf49b180438ce4f4df02d8b), [`2fea150`](https://github.com/ogygiajs/ogygia/commit/2fea1504b09861d153e96850060a07e75a6a1189), [`096de6c`](https://github.com/ogygiajs/ogygia/commit/096de6c511675e5555f3843860a042a28135246d), [`a4de38a`](https://github.com/ogygiajs/ogygia/commit/a4de38a1b1287c5f7d0edd4363ce28cd766bdd95), [`c688e01`](https://github.com/ogygiajs/ogygia/commit/c688e018abb56ebd2a6ffca50c6bbd7707063e5a), [`a4de38a`](https://github.com/ogygiajs/ogygia/commit/a4de38a1b1287c5f7d0edd4363ce28cd766bdd95), [`a4de38a`](https://github.com/ogygiajs/ogygia/commit/a4de38a1b1287c5f7d0edd4363ce28cd766bdd95), [`6fcf4e2`](https://github.com/ogygiajs/ogygia/commit/6fcf4e2e085c76d417c0a35a8acde7247a527e93), [`a4de38a`](https://github.com/ogygiajs/ogygia/commit/a4de38a1b1287c5f7d0edd4363ce28cd766bdd95), [`a4de38a`](https://github.com/ogygiajs/ogygia/commit/a4de38a1b1287c5f7d0edd4363ce28cd766bdd95), [`e42f8d0`](https://github.com/ogygiajs/ogygia/commit/e42f8d01776fde734a7bd2dcb09b4c36c15818ad), [`d3f9cc7`](https://github.com/ogygiajs/ogygia/commit/d3f9cc76f8d0e15f2d51202225b39e6777e02d08), [`8fa29ec`](https://github.com/ogygiajs/ogygia/commit/8fa29ec466f3aa53c37f4a36988c919ff8357287), [`a46af31`](https://github.com/ogygiajs/ogygia/commit/a46af313cb0fb9fc2406db3f1017b4cc9672a4ab), [`c7ed8cf`](https://github.com/ogygiajs/ogygia/commit/c7ed8cf9a60aba97dca1b348197057b2db5baf2c), [`1f2bdb7`](https://github.com/ogygiajs/ogygia/commit/1f2bdb7b7060e58587195267e78cc905d717e816), [`586d8d6`](https://github.com/ogygiajs/ogygia/commit/586d8d684973579d44582015dfb4bb2b0205795e), [`f9ebb02`](https://github.com/ogygiajs/ogygia/commit/f9ebb024cf1ca688435e9dcc4106931cf43efe9a), [`fe5c2c8`](https://github.com/ogygiajs/ogygia/commit/fe5c2c85fb622d2edff58fd16ea2a9aa59fbe2c0), [`5c5b673`](https://github.com/ogygiajs/ogygia/commit/5c5b673bf1d376def92c39ae3588d2e3db7c682d), [`55177a4`](https://github.com/ogygiajs/ogygia/commit/55177a4dcad68fa3b5740738fe8c9b30feb8914d), [`78c6d48`](https://github.com/ogygiajs/ogygia/commit/78c6d486d863758ee16f01c25dd804da66354e18), [`2378a3c`](https://github.com/ogygiajs/ogygia/commit/2378a3cf092ae7f9d30db416b060841e83e47386), [`e39d03c`](https://github.com/ogygiajs/ogygia/commit/e39d03ca7a11b971ea4bf90a1aec300a12780443), [`9d5cdfa`](https://github.com/ogygiajs/ogygia/commit/9d5cdfa5a63c5b058aab29c235b2f8fd16f0b190), [`b60d52f`](https://github.com/ogygiajs/ogygia/commit/b60d52ffd442da8707e341cc503e5a70059b00be), [`5a43fea`](https://github.com/ogygiajs/ogygia/commit/5a43feaf0a0bcedb2bbfa9d4955a3e9e923fb6c7), [`e61ca82`](https://github.com/ogygiajs/ogygia/commit/e61ca82de61bbd879ad22b4341042aba0123a1a4), [`0ecb8af`](https://github.com/ogygiajs/ogygia/commit/0ecb8afffd51007af82345e981a5ca0040b07693), [`78f3edd`](https://github.com/ogygiajs/ogygia/commit/78f3eddb26eb19f513c3ab237a8513f609128242), [`53e96f0`](https://github.com/ogygiajs/ogygia/commit/53e96f00b653f74efa8850eb9cce740eb3f9b5fe), [`ea6effb`](https://github.com/ogygiajs/ogygia/commit/ea6effbecb17e8b3e81ef77c82be21ceb756952d), [`cea7fe0`](https://github.com/ogygiajs/ogygia/commit/cea7fe0cac9df1017a6e7a43091a9440a96d35ff), [`b168cf7`](https://github.com/ogygiajs/ogygia/commit/b168cf7360159f13c8e0d4df87cc3b1ee36f007e), [`13b589f`](https://github.com/ogygiajs/ogygia/commit/13b589fd636055584bc4e231fced8737613317f2), [`4b7d56b`](https://github.com/ogygiajs/ogygia/commit/4b7d56bf94b728c03c9fe5aea86f27d209034831), [`886446f`](https://github.com/ogygiajs/ogygia/commit/886446fc7b3542ad0045364389874685b2bb5186), [`5c3b43c`](https://github.com/ogygiajs/ogygia/commit/5c3b43cb66e430d9a507a6cd35cd63b8dbfe0f8f), [`ddbf46e`](https://github.com/ogygiajs/ogygia/commit/ddbf46e998706dade989fa2c6d096fb0d658f558), [`096de6c`](https://github.com/ogygiajs/ogygia/commit/096de6c511675e5555f3843860a042a28135246d), [`b970e6d`](https://github.com/ogygiajs/ogygia/commit/b970e6d75f549c929f934ec3c55f5c4dabb33ef9), [`07d2165`](https://github.com/ogygiajs/ogygia/commit/07d2165cc8d9fd0de906900292fa6c83f5f1db68), [`bae4982`](https://github.com/ogygiajs/ogygia/commit/bae49821e83374a6b2440a965c9902b3ea6386c9), [`5ff44f8`](https://github.com/ogygiajs/ogygia/commit/5ff44f831df630b75c2a6151fa09afea4c164a84), [`88858cc`](https://github.com/ogygiajs/ogygia/commit/88858cc751ffb57d16436c287a67b14e994f3eab), [`1073b6a`](https://github.com/ogygiajs/ogygia/commit/1073b6a86d47169da4897dcd8dbd296956d56868), [`ddbf46e`](https://github.com/ogygiajs/ogygia/commit/ddbf46e998706dade989fa2c6d096fb0d658f558), [`709372e`](https://github.com/ogygiajs/ogygia/commit/709372e69b9200f8af3a556b9029646fad26f725), [`8bc2778`](https://github.com/ogygiajs/ogygia/commit/8bc2778a860f3aad060c5fa27ab808f4de97def4), [`d70e275`](https://github.com/ogygiajs/ogygia/commit/d70e275a2fb1f85e93f6f7c46d501008b68e8bd7), [`1b08deb`](https://github.com/ogygiajs/ogygia/commit/1b08debe6cf6a85659a75543d638a4e391551a48), [`493898d`](https://github.com/ogygiajs/ogygia/commit/493898d8f70b822d4221f2d0fef1d3924460634a), [`acfd819`](https://github.com/ogygiajs/ogygia/commit/acfd81968951124481e7e495e4799ca2076d2d02), [`dfb60d0`](https://github.com/ogygiajs/ogygia/commit/dfb60d0b1af6448782943a6e1856efc9b5572c38), [`dfb60d0`](https://github.com/ogygiajs/ogygia/commit/dfb60d0b1af6448782943a6e1856efc9b5572c38), [`4fda955`](https://github.com/ogygiajs/ogygia/commit/4fda955835f6bc298cdb47d75aeebb375c30fd77), [`0602ba2`](https://github.com/ogygiajs/ogygia/commit/0602ba20ede0cf5d4ea444e05bb6351f6fad6ac1), [`c429240`](https://github.com/ogygiajs/ogygia/commit/c42924059f360da15e59b52b8e0a23f850c71242), [`234a23d`](https://github.com/ogygiajs/ogygia/commit/234a23dfbe35ad6139debe8629bc1f9e47368f75), [`493898d`](https://github.com/ogygiajs/ogygia/commit/493898d8f70b822d4221f2d0fef1d3924460634a), [`95dc4e3`](https://github.com/ogygiajs/ogygia/commit/95dc4e3702a824d66df5cb80d960985e5b1e6bc8), [`779fa59`](https://github.com/ogygiajs/ogygia/commit/779fa59fbcb644bb72076a83c54b96a45bf57e00), [`c92ebbb`](https://github.com/ogygiajs/ogygia/commit/c92ebbb4a0771228b655fd7c731a0bd83a58982a)]:
  - @ogygia/compiler@0.14.0
