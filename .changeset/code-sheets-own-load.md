---
'@ogygia/core': patch
'@ogygia/compiler': patch
---

Island files claim their stylesheets by the URLs their build lists, so islands loading at once keep only their own sheets and a shared, already-loaded sheet stays; a list in another shape warns `island_sheets_unread`.
