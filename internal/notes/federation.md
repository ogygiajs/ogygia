# federation v2 — peers, remote regions, and cross-app thaw

## Security review of the changes

- Trust becomes bidirectional but stays per-peer and key-bound: an MFE can only thaw tags under
  its own name because the receiver prefixes with the name the SIGNATURE identifies, never a name
  in the body. A rogue peer cannot thaw another peer's tags.
- `/og/thaw` is signed + replay-guarded + deduped; an unsigned call is a 401 before any work; a
  notice carries no data, only tags, so its blast radius is "re-render some pages".
- Deleting `proxy()` removes the one endpoint that converted browser input into signed calls.
  Capabilities are minted server-side per render; props are sealed and MAC-verified.
- `visitor()` at hole time runs on the shell with the browser's cookies, so a frozen (anonymous)
  shell can still serve personal holes — same posture as a local deferred region.
