---
'@ogygia/rewrite': patch
---

The rewrite scan no longer reads a `<script>` or `<style>` left open across stream chunks again in full each chunk, so a long streamed script costs time in step with its length.
