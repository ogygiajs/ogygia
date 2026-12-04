---
'@ogygia/core': patch
---

The markup walk reads `<svg>` and `<math>` as the browser does: CDATA there is text, `style`, `title` and `script` there hold markup, and HTML rules come back inside `foreignObject`, `mi` and the like, and after a tag that breaks out (`<p>`, `<div>`).
An end tag inside svg that closes an HTML element around it (`<foreignObject><div><svg></div>`) closes that svg too, as the browser does.
An end tag that closes an HTML element an `<svg>` or `<math>` sits in (`<div><svg></div>`) closes the svg too, and one the browser ignores leaves it open: a `<style>` or `<script>` after it is read as the browser reads it.
A `<font>` with `color`, `face` or `size` breaks out of svg and math, and an `<annotation-xml>` whose `encoding` is `text/html` or `application/xhtml+xml` holds HTML, as the browser reads them.
Markup with many end tags that close nothing (deep, mismatched svg) is read in linear time; it was quadratic.
Search text drops an inline svg's `<style>` and `<script>` text and keeps its `<title>` and CDATA words.
