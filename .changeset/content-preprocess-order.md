---
'@ogygia/content': patch
---

The documented preprocess order is now `[...preprocess(), vitePreprocess()]`, and a preprocessor with a script or style step listed before the markdown preprocessor stops the build with `content_preprocess_order`, since it compiled code fences as code.
