# Load scheduler — one queue for every download ogygia starts on its own

## Not done (deliberately)

- Server-side hole fetch preloads (`<link rel=preload as=fetch>` for `when: load` holes) keep the
  default priority: the server can't see the viewport, and those holes asked to load at once.
- The runtime's own modulepreloads in the HTML: it must boot early (it defines the regions).
- `preload(region)` (public, client): an explicit call is intent; it keeps its own direct fetch.
