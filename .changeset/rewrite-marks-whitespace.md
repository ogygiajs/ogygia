---
'@ogygia/rewrite': patch
---

A restored element whose render writes `og-shadow`, `og-h` or another mark after a newline, a tab, a form feed, a carriage return or a slash, or in upper case, is restored as one written after a space; it was quietly left unrestored, its `usedBy` sheet keys were not added, and `.check()` did not count it.
Taking ogygia's marks out of a render's start tag keeps every other attribute as the browser reads it (a tag name or an unquoted value no longer runs into the attribute after it), and a second `og-h` on one tag, which the browser drops, no longer counts as a restored element.
A `match`, `hold` or `holdContent` test that throws fails only the element it was asked about, said as `rewrite_element_failed`, instead of failing the whole response.
A held element with no end tag of its own (`<p>a<p>b`, or `<x-panel/>` in HTML) fails its element with the new code `rewrite_held_unclosed` instead of reaching `render` unheld, and an element of the held name closed on itself inside `<svg>` no longer keeps the held element open.
An element whose text spells `og-shadow` over and over no longer makes the settle step quadratic: it reads the text once.
An `og-h` a render writes as an id ogygia never writes (`00`, `0x0`, ` 1`) counts as a lost mark (`rewrite_marks_lost`) instead of quietly leaving the element unrestored; every reader of ogygia's ids takes the same rule.
A `match` test that throws on an element a stream chunk cuts says `rewrite_element_failed` with its reason in every build, not only the dev-time `rewrite_element_split`.
Inside an svg `<foreignObject>` (and math's `<mi>`, `<mtext>` and the like) HTML rules are back: a tag closed on itself there stays open, as the browser keeps it, for `hold`, `holdContent`, `match` and the restore marks.
With `holdContent`, a content mark after a tag the render closed on itself in HTML (`<div/>`) puts the content at its holder's start, not inside that tag.
A render or `page` function that drops or spoils the mark of a restored element's child (`og-c="0.01"`, `<!--og-c 0.x t-->`) is said as `rewrite_marks_lost` (`rewrite_page_failed` for `page`) instead of quietly losing that child's restore.
Inside `<svg>` or `<math>`, CDATA is read as text and `style`, `title` and `script` hold markup, as the browser reads them: a mark-like tag inside CDATA is no longer planned or restored, and one inside an svg `<style>` is.
The settle step reads a render's output in one pass, a little faster than before on every page.
Keep HTML comments in what `render` returns: ogygia marks a restored element's text children with comments (`<!--og-c 0.1 t-->`), and a render that drops them now fails that element with `rewrite_marks_lost` instead of restoring it wrong.
Every step of a rewrite (scan, hold, the restore marks, settle, `usedBy`) reads tags through one model of the browser's open elements: an end tag that closes an HTML element an `<svg>` or `<math>` sits in closes them too, so a mark-like tag in a `<style>` after it is never planned or restored.
A render whose end tag the browser would ignore (`</x-card>` past an unclosed `<div>` or `<p>`), so that the element would take in the page after it, now fails its element with `rewrite_element_failed` instead of going out.
A held element ends where the browser ends it: one its parent's end tag closes (`<b><x-panel/></b>`) fails with `rewrite_held_unclosed` instead of reaching a later `</x-panel>`, and around svg nested in a `foreignObject` the held element's own end tag is found as the browser finds it.
