---
'@ogygia/image': patch
---

Only a page's frontmatter becomes image descriptors: a markdown link to a local image (`[photo](./a.png)`) stays a link in `metadata.links` (it became an image import, and failed the build with `image_not_found` when no such file was there), and a frontmatter value holding `</script>` stays escaped on a page with a frontmatter image.
