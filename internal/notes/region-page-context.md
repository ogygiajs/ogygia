# Region page context: the page a render belongs to

## The rule

A region's page identity may travel (Referer); page.data is looked up for this visitor and never accepted from the browser.

- On a Kit-hydrated page the merge cannot touch Kit's `page.data`: the app refreshes it
  (`invalidateAll()`) before refreshing the region; dev warns.
- `locals` a layout load sets are not part of a page: a remote call never runs the layout load, so a
  component reading such a local needs the app to set it in the remote call (Kit's model).

No new public API. No change in the app's components.
