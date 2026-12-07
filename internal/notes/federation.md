# federation v2 — peers, remote regions, and cross-app thaw

## 3. Provenance rides the wire

A fragment's answer carries the receipts its render filed (`og.source`) and the ones it adopted
from its own peers, prefixed by the peer they came through. The shell files its stored page under
them (`r:<peer>:<tag>` for each receipt, `p:<peer>:<path>`, one blanket `a:<peer>`), so a peer's invalidation
names what the shell holds (`packages/federation/src/wire.ts`).

## 4. Cross-app thaw: notices

An invalidation on any app is announced to every peer that baked its fragments, as a signed
`/og/thaw` notice of tags (`packages/federation/src/federate.ts`, sent through an outbox). The
receiver prefixes the tags with the sender's name, evicts and purges, and tells its own consumers in
turn. Like an edge purge, a peer that is down never fails a publish: past its retries the outbox
gives up and says so (`federation_thaw_notice_failed`).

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
