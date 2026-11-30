---
'@ogygia/rewrite': patch
---

`.check()` no longer rejects under jsdom 27 to 30 when the markup has a restored host (`Cannot read properties of null (reading 'customElements')`), for a region and for a document; the restorer on a page restores in those test environments too.
