# devtools-off

The size gate's proof that `devtools({ dock: false, profiler: false })` ships nothing (#2619): the
same page as `apps/one-island`, with that plugin listed. `apps/palaestra/e2e/bundle-size.ts` (its
`PAGES`) builds both and requires this page's JS to weigh exactly what One island's does. Internal.
Never published or deployed.
