---
'@ogygia/rewrite': patch
---

The restorer splits `og-shadow` and `og-keep` on any HTML whitespace (tab, line feed, form feed, carriage return, space), so `og-shadow="a\nb"` adopts both sheets and `og-keep` with a tab keeps the attribute it names.
