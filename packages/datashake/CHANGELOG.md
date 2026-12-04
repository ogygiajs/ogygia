# @ogygia/data-shake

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
