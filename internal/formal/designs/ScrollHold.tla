---- MODULE ScrollHold ----
\* A Back or Forward's hold on where its page is (packages/core/src/runtime/router-nav.ts
\* hold_scroll, called once the page went in). The page goes to where the visitor left it at once,
\* as near as its height lets it, with the browser's anchoring off. Then the hold watches: each
\* change of the page's size (a ResizeObserver) puts it back; each island above the saved place
\* that wakes on its own says so (`ogygia:hydrated`), and once none is left asleep, a frame later
\* a timer of 0 ends the hold. The visitor's wheel, touch, pointer or key ends it, and so does the
\* page's visit ending, a scroll the hold did not make (heard as the browser's scroll event), and a
\* timer of SCROLL_HOLD_MS. An end lets go of all of it and gives the browser its anchoring back.
\*
\* The browser's frame runs in its order: the scroll events first, then the frame callbacks, then
\* the size observers; a timer is a task between frames.
\*
\* Not modelled: which islands count as above (islands_above's boxes: scroll-hold.test.ts), a
\* change of the page's width, the scroll's left, a scroll the visitor makes with no wheel, touch,
\* pointer or key (a scrollbar dragged: its pointer is one), and the page's height past two sizes
\* (too short to reach the place, then tall enough).
EXTENDS Prelude, Planted

CONSTANTS Regions

\* room: how far the page can scroll (1: short of the saved place, 2: past it). y: where the page
\* is ("clamp": as far as a short page goes, "saved": where the visitor left it, "app": where the
\* app's own scroll took it). at: where the hold last put it. open: the hold is on. anchor: the
\* browser's anchoring ("off" while held). asleep: the islands above the saved place not yet woken.
\* frame: a frame callback is asked for. zero: the timer of 0 is set. rounds: SCROLL_HOLD_MS timers
\* gone by (0 or 1, only with deadline_waits). resized: a change of size the observer has yet to
\* hear. scrolled: a scroll event the hold has yet to hear. visitor: the visitor scrolled, clicked or
\* typed. left: the visit ended. why: why the hold ended ("" while on).
VARIABLES room, y, at, open, anchor, asleep, frame, zero, rounds, resized, scrolled, visitor,
    left, why

vars == <<room, y, at, open, anchor, asleep, frame, zero, rounds, resized, scrolled, visitor,
    left, why>>

P == INSTANCE ScrollHoldPromise

\* As near to the saved place as the page's room lets it be.
Near(r) == IF r = 2 THEN "saved" ELSE "clamp"

\* The hold starts: the page is put as near the saved place as it goes (from the top, where the
\* swap left it: a scroll), with the islands above that have not woken yet; with none, the frame is
\* asked for at once.
Init ==
    /\ room \in {1, 2}
    /\ y = Near(room)
    /\ at = y
    /\ open = TRUE
    /\ anchor = "off"
    /\ asleep \in SUBSET Regions
    /\ frame = (asleep = {})
    /\ zero = FALSE
    /\ rounds = 0
    /\ resized = FALSE
    /\ scrolled = TRUE
    /\ visitor = FALSE
    /\ left = FALSE
    /\ why = ""

\* The hold ends for `w`: it lets go of its listeners, observer and timers, and gives the browser
\* its anchoring back.
Close(w) ==
    /\ open' = FALSE
    /\ anchor' = IF Bug("anchor_left_off") THEN "off" ELSE "on"
    /\ frame' = FALSE
    /\ zero' = FALSE
    /\ resized' = FALSE
    /\ scrolled' = FALSE
    /\ why' = w

\* The rest of the page lays out: it can scroll past the saved place now.
Grow ==
    /\ room = 1
    /\ room' = 2
    /\ resized' = open
    /\ UNCHANGED <<y, at, open, anchor, asleep, frame, zero, rounds, scrolled, visitor, left, why>>

\* An island above wakes (its `ogygia:hydrated`); with the last one, the frame is asked for.
Wake(r) ==
    /\ r \in asleep
    /\ asleep' = asleep \ {r}
    /\ frame' = (frame \/ (open /\ (asleep' = {} \/ Bug("ends_on_first_wake"))))
    /\ UNCHANGED <<room, y, at, open, anchor, zero, rounds, resized, scrolled, visitor, left, why>>

\* The app scrolls the page elsewhere itself.
AppScroll ==
    /\ y # "app"
    /\ y' = "app"
    /\ scrolled' = open
    /\ UNCHANGED <<room, at, open, anchor, asleep, frame, zero, rounds, resized, visitor, left, why>>

\* The visitor scrolls, clicks or types.
Input ==
    /\ ~visitor
    /\ visitor' = TRUE
    /\ IF open /\ ~Bug("deaf_to_input")
       THEN Close("input")
       ELSE UNCHANGED <<open, anchor, frame, zero, resized, scrolled, why>>
    /\ UNCHANGED <<room, y, at, asleep, rounds, left>>

\* The visit ends: a newer navigation took over.
Leave ==
    /\ ~left
    /\ left' = TRUE
    /\ IF open /\ ~Bug("outlives_visit")
       THEN Close("visit")
       ELSE UNCHANGED <<open, anchor, frame, zero, resized, scrolled, why>>
    /\ UNCHANGED <<room, y, at, asleep, rounds, visitor>>

App ==
    \/ Grow
    \/ \E r \in Regions : Wake(r)
    \/ AppScroll
    \/ Input
    \/ Leave

\* The observer hears the page's size changed and puts it back, unless it is there.
Put ==
    IF y = "saved" \/ Bug("no_resize_put")
    THEN UNCHANGED <<y, at, scrolled>>
    ELSE /\ y' = Near(room)
         /\ at' = y'
         /\ scrolled' = (y' # y)

\* The browser's frame, with a frame callback asked for: the callback sets the timer of 0, and a
\* change of size waiting is heard after it.
Frame ==
    /\ frame
    /\ ~scrolled
    /\ frame' = FALSE
    /\ zero' = TRUE
    /\ resized' = FALSE
    /\ IF resized THEN Put ELSE UNCHANGED <<y, at, scrolled>>
    /\ UNCHANGED <<room, open, anchor, asleep, rounds, visitor, left, why>>

\* The browser's frame, with no frame callback asked for: the observer hears the change of size.
Resize ==
    /\ resized
    /\ ~scrolled
    /\ ~frame
    /\ resized' = FALSE
    /\ Put
    /\ UNCHANGED <<room, open, anchor, asleep, frame, zero, rounds, visitor, left, why>>

\* The browser's scroll event: one the hold did not make (the page is neither at the saved place
\* nor where it last put it) ends the hold.
Scroll ==
    /\ scrolled
    /\ IF (IF Bug("own_scroll_ends") THEN y # "saved" ELSE y \notin {"saved", at})
       THEN Close("scroll")
       ELSE /\ scrolled' = FALSE
            /\ UNCHANGED <<open, anchor, frame, zero, resized, why>>
    /\ UNCHANGED <<room, y, at, asleep, rounds, visitor, left>>

\* The timer of 0, a frame after the islands above settled, ends the hold.
Zero ==
    /\ zero
    /\ Close("settled")
    /\ UNCHANGED <<room, y, at, asleep, rounds, visitor, left>>

\* The timer of SCROLL_HOLD_MS ends the hold (with deadline_waits, it waits another while an island
\* above still sleeps).
Deadline ==
    /\ open
    /\ ~Bug("no_deadline")
    /\ IF Bug("deadline_waits") /\ asleep # {}
       THEN /\ rounds' = 1 - rounds
            /\ UNCHANGED <<open, anchor, frame, zero, resized, scrolled, why>>
       ELSE /\ Close("deadline")
            /\ UNCHANGED rounds
    /\ UNCHANGED <<room, y, at, asleep, visitor, left>>

\* What is owed: the hold, once on, ends.
Owers == {"hold"}
Busy(o) == open
OwedBy(o) == Frame \/ Resize \/ Scroll \/ Zero \/ Deadline

PutBack == P!PutBack(open, ~resized /\ ~scrolled, y, Near(room))
UntilVisitor == P!UntilVisitor(visitor, open)
EndsOnlyWhen ==
    [][P!EndsOnlyWhen(open /\ ~open', asleep = {}, why' = "deadline", visitor', left',
        scrolled /\ why' = "scroll" /\ y \notin {"saved", at})]_vars
AnchoringOff == P!AnchoringOff(open, anchor = "off")
GoneWithVisit == P!GoneWithVisit(left, open)
Ends == ~P!Over(open) ~> P!Over(open)
====
