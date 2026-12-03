---
'@ogygia/image': minor
---

Markdown images are found by mdsvex 1.x's parser, through `@ogygia/content`'s `parsePlugins` step, so they follow its dialect: write an image's title in double quotes (`![alt](./a.jpg "Title")`).
