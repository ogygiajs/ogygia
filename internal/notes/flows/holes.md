# How a hole flows

How a deferred region (a hole: `render: 'deferred'`, a server island) gets its HTML after the page,
as two machines held by each `<ogygia-region>` (`packages/core/src/runtime/region-machines.ts`,
driven from `core.ts`):

- `hole`: the region's **own fetch** of its answer;
- `hole-answer`: what is **on screen** from its answers.

They are two machines because they are independent: an answer can land while the hole waits to
retry, or come from somewhere other than its own fetch (a twin at the same address, a batch, a
preload, a write at its address). If you change how a hole moves, update this note in the same PR.
The diagrams below are drawn from the machines and checked by `packages/core/test/flow-docs.test.ts`.

## 2. The guiding rule

> A hole shows its fallback until an answer for it lands, and only an answer for it. Its own fetch
> retrying, failing or being called off never takes away an answer already on screen.

So:

- an answer for its address that lands from anywhere ends the hole's own waiting (a retry it
  waited for is called off), and the answer stands;
- a failed fetch only retries while nothing for its address is on screen; with an answer for its
  address up, it goes back to rest. An answer for an address the hole was re-minted away from is
  not one (5.8, 5.10);
- a hole that leaves the page drops its schedules, its retry, and its place in a shared fetch; the
  answer stays with the element, so a region put back keeps what it showed.

<!-- graph:hole -->

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> armed
    idle --> fetching
    armed --> idle
    armed --> fetching
    armed --> failed
    fetching --> idle
    fetching --> retrying
    fetching --> offline
    fetching --> failed
    retrying --> idle
    retrying --> armed
    retrying --> fetching
    retrying --> failed
    offline --> idle
    offline --> armed
    offline --> fetching
    failed --> idle
    failed --> armed
    failed --> fetching
```

<!-- /graph -->
<!-- graph:hole-answer -->

```mermaid
stateDiagram-v2
    [*] --> none
    none --> answered
    none --> kept
    answered --> answered
    answered --> kept
    kept --> answered
    kept --> kept
```

<!-- /graph -->

## 5. Scenarios

### 5.1 A twin answers while the hole waits to retry

Test: `packages/core/test/browser/hole-lifecycle.test.ts` › `a hole its twin answers while it waits
to retry still wakes its island`.

1. The hole's fetch fails: `fetching → retrying`, and it waits in the page's retries, a task of the
   visit.
2. Its twin's fetch answers the address: `hole-answer none → answered`, and `#answered()` moves
   `retrying → idle`. Leaving `retrying` ends the wait and takes the hole out of the page's
   retries: no second fetch.
3. The answer's island is armed and wakes (the region-wake note).

### 5.2 A kept fallback, then a real answer

Test: `packages/core/test/browser/hole-lifecycle.test.ts` › `a kept fallback that later gets a real
answer is not kept any more, and its island wakes`.

1. The server says `keepFallback()`: `none → kept`.
2. A later answer (a refresh): `kept → answered`; the island in it wakes.

### 5.3 A refetch that fails

Test: `packages/core/test/browser/hole-lifecycle.test.ts` › `a hole whose own fetch fails (%i) after
an answer for its address landed keeps that answer, tells no holeFailed, and rests`.

1. `fetching`; an answer for its address lands from elsewhere (a twin, a write), then its own fetch
   fails, or is refused.
2. With an answer for its address up, `fetching → idle`: no retry loop, the answer on screen is
   untouched, and the hole has not failed. Its answer came, so `holeFailed` is not told.

### 5.4 A refused answer

Tests: `packages/core/test/browser/deferred-endpoint.test.ts` › `a hole answer that was REDIRECTED is
refused: the fallback stands, no retry`; `packages/core/test/browser/early-holes.test.ts` › `a refused
answer stays at its address: the hole that wakes later is refused too, and asks nothing`, and › `a
refused answer the hole joined while it was out is not handed to it again: its next ask goes to the
network (#1752)`.

1. `fetching`; the answer is refused.
2. `fetching → failed`; `hole-answer` stays `none`. The refusal is held at the address only until a
   hole hears it (frame-store.ts `ensure`): one the page's early start got before any hole asked
   waits there, and the hole that asks later is refused too, without a fetch; one a hole heard is
   not handed out again, so the next ask there (a twin, or the hole put back) goes to the network.
   A 403 that names another build (`sig`, `shape`, `foreign-key`) is not final: the hole asks once
   more (`region_other_build`, #1752).

### 5.5 Twins and leaving

Test: `packages/core/test/browser/hole-twins.test.ts` › `a copy that leaves does not cancel its twin’s
retry`.

1. Two holes at one address share one fetch; it fails, both `retrying`.
2. One leaves the page: its teardown moves it to `idle` and takes it out of the shared fetch. The
   other's retry goes on.

### 5.6 Schedules leave with the state

Tests: `packages/core/test/browser/hole-lifecycle.test.ts` › `a hole that arms two media schedules
disarms both when it leaves`, and `a hole whose prefetch and island both wait to be visible stops
watching for both when it leaves`.

1. `armed`: two schedules' listeners are set in the visit.
2. The region leaves: `armed → idle`; closing the visit drops every listener.

### 5.7 A failure that lands as it leaves

Test: `packages/core/test/browser/hole-lifecycle.test.ts` › `a hole whose failed fetch lands as it
leaves the page settles quietly, whatever the timing`.

1. `fetching`; the region leaves (`→ idle`) as the fetch fails.
2. The failure finds the visit gone and does nothing: no retry, no message.

### 5.8 A refresh re-mints a hole while its first fetch is out

Test: `packages/core/test/browser/hole-lifecycle.test.ts` › `a refresh that re-mints a hole while its
first fetch is out shows the new address’s answer, not the old one`.

1. `fetching` at the first address; a live tick re-mints the hole at a new one.
2. `#bind()` moves to the new address and `fetching → idle`: the old fetch is left, and the hole
   asks the new address.
3. The new answer paints. The old one, landing later, is for a call this hole no longer is: it never
   paints. Nor does a frame the old address handed before the re-mint and still queued, or still
   waiting for its sheets or `answerParsed`: it is STALE, the hole keeps what it showed, and
   `answerPlaced` and `holeAnswered` are not told. Its page facts reach no page, and no region uses
   its sheets: only an answer that paints is taken (`take_answer`; test:
   `packages/core/test/browser/dropped-answer-facts.test.ts`). Tests: › `an answer from its old
   address that lands after a re-mint paints nothing and is not one for the new address: a refusal
   there leaves it failed`, and › `an answer from its old address that lands after a re-mint, while the new
   address waits to retry, does not call off that retry`.

### 5.9 A hole answered twice

Test: `packages/core/test/browser/hole-lifecycle.test.ts` › `a hole answered twice moves once per
answer, and the second answer is the one on screen`.

1. The first answer: `none → answered`.
2. A refresh answers again: `answered → answered`, and the second answer is the one on screen.

### 5.10 A re-minted hole's fetch fails

Tests: `packages/core/test/browser/hole-lifecycle.test.ts` › `a hole re-minted at an address that
refuses fails and tells holeFailed, though its old address’s answer is still up`, and › `a hole
re-minted at an address whose fetch errs retries it, though its old address’s answer is still up`.

1. The old address's answer is on screen; a refresh re-mints the hole and it fetches the new one.
2. That answer is for a call this hole no longer is, so the fetch fails as with nothing on screen:
   a server error retries (`fetching → retrying`), a refusal fails (`fetching → failed`) and tells
   `holeFailed`. The old answer stays up until the new one lands.
3. An answer counts for the address it came from, not the one the hole is at when it paints: the
   old answer painted again when the hole is put back on the page still leaves the new address
   owed, and a hole put back asks it. That repaint, landing after the new address refused or erred,
   leaves the hole failed or retrying: only an answer for the address the hole is at ends its
   waiting. Its schedule is spent (it had an answer), so the page's try asks the new address at
   once, as a refresh's retry does; only a hole that never had an answer waits for its schedule
   again. Test: › `a re-minted hole put back, whose new address errs, tries again and settles`. A
   frame the old address handed before the re-mint paints nothing (5.8), so it neither answers the
   new address nor calls off its retry. Tests: › `a re-minted hole taken off and put
   back with its old address’s answer asks its new address, and a refusal there fails it`, › `a
   re-minted hole put back, whose repaint of its old address’s answer lands after its new address
   refused, stays failed`, and the two in 5.8.

### 5.11 A layout hole's answer waits for its sheets across a navigation

Tests: `packages/core/test/browser/layout-hole-sheet-nav.test.ts` › `a layout hole’s answer that
waits for its sheet across a navigation still waits for it on the next page`, and › `a layout
hole’s answer that waits for its sheet across a navigation brings its page facts to the next page`.

1. A hole in a layout answers on one page; its answer waits for its sheet.
2. The visitor goes to the next page. The swap keeps the hole on screen, and the first page's visit
   ends.
3. The wait for the sheet is the region's, not the visit's (`region_fragment`'s `owner`), and while
   it waits the sheet counts as the region's (`wait_on_sheets`): the swap's release of the head
   nodes the next page does not list keeps it, and its download goes on. The answer paints as that
   download ends, as it would have on the first page, not at the 5 s cap. Only the region's end
   makes the wait `STALE`, and then nothing paints.
4. The answer paints into the next page, so its page facts are queued on the visit on screen as it
   paints (`take_answer`), and the next page's hydrate merges them into `page.data`. Dropping the
   paint instead would leave a hole that stays on screen showing its fallback: its fetch already
   came back, and nothing asks again.
