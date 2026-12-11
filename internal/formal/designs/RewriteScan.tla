---- MODULE RewriteScan ----
\* The rewrite's scan of a streamed page (packages/rewrite/src/scan.ts: scan, read, may_match,
\* comment_carry; packages/core/src/open-elements.ts: OpenElements.doubt and doubts, the markup
\* walk's cursor in packages/core/src/markup-walk.ts).
\*
\* The page writes its markup a piece at a time (the app's steps), and sends what it wrote as a
\* chunk (the app's step too: Kit's stream). The pieces: a table, a cell in it (`<tr><td>`), text
\* straight in a table (which the browser moves out before the table), a table's end, a matched
\* element and its end, a comment and its end, and a matched element written inside a comment.
\* The scan reads each chunk as it is sent, in the same step: a chunk with no matched element's
\* name, no matched element open and nothing left open by the last chunk it read waits, unread,
\* until a later chunk is read (then it is read first). It carries what a chunk leaves open (a
\* comment) in front of the next chunk it reads, and keeps the page's open elements: where the
\* browser moved text out of a table, a doubt is on until that table closes (the outermost such
\* table still open). A matched element closed in the chunk it opened in is found, unless a doubt
\* was on as it opened, began while it was open, or is on as it closes: then it is refused. One
\* still open as its chunk ends is said split, and a later chunk says nothing more of it. A chunk is
\* said safe for a script when it was read and ends outside every comment and matched element.
\*
\* The pieces nest as written (each end tag closes the element it names, the innermost), so the walk
\* is exact and the browser's elements are the scan's; a host or a comment opens only where none is
\* open. Not modelled: chunks cut inside a tag or a comment's text (the chunk-cut property test of
\* #2816, packages/rewrite/test/scan-cuts-fuzz.test.ts, cuts html-fuzz pages anywhere), a table
\* straight in a table and the other steps the walk is unsure of for ever (#2396's differential
\* tests hold them), raw text, svg, math and templates, and a match test that throws.
EXTENDS Prelude, Planted

CONSTANTS MaxPieces, MaxDepth

\* The page as written: open, the elements it has open (outermost first: "table", "cell",
\* "host"); comment, it is inside a comment; moved, the places in open of the tables whose text the
\* browser moved out; hosts, each matched element written, in order: written inside a comment
\* (hid), a doubt reached it (doubted), a chunk boundary cut it (cut), its end tag written
\* (closed), and what the scan said of it (out: "" nothing, "found", "refused", "split").
\* The scan: doubt, the place of the table whose doubt is on (0: none); scom, it reads a comment
\* open; hon, it has a matched element open; here, that element opened in this chunk; hdoubt, a
\* doubt reached it so far; reads, this chunk is read as it is sent. written: pieces written;
\* unsent: some are not sent yet; said: whether the last chunk sent was said safe, and whether it
\* ended outside every comment and matched element; last: the last step.
VARIABLES open, comment, moved, hosts, doubt, scom, hon, here, hdoubt, reads, written, unsent,
          said, last

vars == <<open, comment, moved, hosts, doubt, scom, hon, here, hdoubt, reads, written, unsent,
          said, last>>

P == INSTANCE RewriteScanPromise

Init ==
    /\ open = <<>>
    /\ comment = FALSE
    /\ moved = {}
    /\ hosts = <<>>
    /\ doubt = 0
    /\ scom = FALSE
    /\ hon = FALSE
    /\ here = FALSE
    /\ hdoubt = FALSE
    /\ reads = FALSE
    /\ written = 0
    /\ unsent = FALSE
    /\ said = [safe |-> FALSE, outside |-> TRUE]
    /\ last = "none"

Top == IF open = <<>> THEN "body" ELSE open[Len(open)]
HostOpen == "host" \in Range(open)
H == Len(hosts)

\* The page writes one more piece, of kind k.
Write(k) ==
    /\ written < MaxPieces
    /\ written' = written + 1
    /\ unsent' = TRUE
    /\ last' = k

Table ==
    /\ ~comment
    /\ Top # "table"
    /\ Len(open) < MaxDepth
    /\ Write("table")
    /\ open' = Append(open, "table")
    /\ UNCHANGED <<comment, moved, hosts, doubt, scom, hon, here, hdoubt, reads, said>>

Cell ==
    /\ ~comment
    /\ Top = "table"
    /\ Len(open) < MaxDepth
    /\ Write("cell")
    /\ open' = Append(open, "cell")
    /\ UNCHANGED <<comment, moved, hosts, doubt, scom, hon, here, hdoubt, reads, said>>

CellEnd ==
    /\ ~comment
    /\ Top = "cell"
    /\ Write("cell_end")
    /\ open' = SubSeq(open, 1, Len(open) - 1)
    /\ UNCHANGED <<comment, moved, hosts, doubt, scom, hon, here, hdoubt, reads, said>>

\* Text straight in a table: the browser moves it out, before the table.
Text ==
    /\ ~comment
    /\ Top = "table"
    /\ Write("text")
    /\ moved' = moved \cup {Len(open)}
    /\ doubt' = IF doubt = 0 \/ Len(open) < doubt \/ Bug("newest_table_wins") THEN Len(open)
                ELSE doubt
    /\ hdoubt' = IF hon /\ ~Bug("began_while_open_ignored") THEN TRUE ELSE hdoubt
    /\ hosts' = IF HostOpen THEN [hosts EXCEPT ![H].doubted = TRUE] ELSE hosts
    /\ UNCHANGED <<open, comment, scom, hon, here, reads, said>>

TableEnd ==
    /\ ~comment
    /\ Top = "table"
    /\ Write("table_end")
    /\ open' = SubSeq(open, 1, Len(open) - 1)
    /\ moved' = moved \ {Len(open)}
    /\ doubt' = IF Bug("doubt_never_ends") THEN doubt
                ELSE IF Bug("inner_close_ends") \/ doubt >= Len(open) THEN 0
                ELSE doubt
    /\ UNCHANGED <<comment, hosts, scom, hon, here, hdoubt, reads, said>>

Host ==
    /\ ~comment
    /\ ~HostOpen
    /\ Top # "table"
    /\ Len(open) < MaxDepth
    /\ Write("host")
    /\ open' = Append(open, "host")
    /\ hosts' = Append(hosts, [hid |-> FALSE, doubted |-> (moved # {}), cut |-> FALSE,
                               closed |-> FALSE, out |-> ""])
    /\ hon' = TRUE
    /\ here' = TRUE
    /\ hdoubt' = (doubt # 0)
    /\ reads' = TRUE
    /\ UNCHANGED <<comment, moved, doubt, scom, said>>

HostEnd ==
    /\ ~comment
    /\ Top = "host"
    /\ Write("host_end")
    /\ open' = SubSeq(open, 1, Len(open) - 1)
    /\ hosts' = [hosts EXCEPT ![H].closed = TRUE,
                              ![H].doubted = @ \/ (moved # {}),
                              ![H].out = IF ~here /\ ~Bug("split_found_later") THEN @
                                         ELSE IF hdoubt \/ doubt # 0 THEN "refused"
                                         ELSE "found"]
    /\ hon' = FALSE
    /\ here' = FALSE
    /\ hdoubt' = FALSE
    /\ UNCHANGED <<comment, moved, doubt, scom, reads, said>>

Comment ==
    /\ ~comment
    /\ ~HostOpen
    /\ Write("comment")
    /\ comment' = TRUE
    /\ scom' = TRUE
    /\ UNCHANGED <<open, moved, hosts, doubt, hon, here, hdoubt, reads, said>>

\* A matched element's tags written inside the comment: text, unless the scan lost the comment.
HiddenHost ==
    /\ comment
    /\ Write("hidden")
    /\ hosts' = Append(hosts, [hid |-> TRUE, doubted |-> (moved # {}), cut |-> FALSE,
                               closed |-> TRUE,
                               out |-> IF scom THEN ""
                                       ELSE IF doubt # 0 \/ Top = "table" THEN "refused"
                                       ELSE "found"])
    /\ reads' = TRUE
    /\ UNCHANGED <<open, comment, moved, doubt, scom, hon, here, hdoubt, said>>

CommentEnd ==
    /\ comment
    /\ Write("comment_end")
    /\ comment' = FALSE
    /\ scom' = FALSE
    /\ UNCHANGED <<open, moved, hosts, doubt, hon, here, hdoubt, reads, said>>

\* The page sends what it wrote since the last chunk, and the scan reads it (or keeps it unread).
Send ==
    /\ unsent
    /\ unsent' = FALSE
    /\ last' = "send"
    /\ LET carried == IF Bug("carry_dropped") THEN FALSE ELSE scom
       IN /\ said' = [safe |-> reads /\ (Bug("safe_in_comment") \/ ~scom) /\ ~hon,
                      outside |-> (~comment /\ ~HostOpen)]
          /\ hosts' = IF HostOpen
                      THEN [hosts EXCEPT ![H].cut = TRUE,
                                         ![H].out = IF here THEN "split" ELSE @]
                      ELSE hosts
          /\ scom' = carried
          /\ reads' = (hon \/ (reads /\ carried))
    /\ here' = FALSE
    /\ UNCHANGED <<open, comment, moved, doubt, hon, hdoubt, written>>

App == Table \/ Cell \/ CellEnd \/ Text \/ TableEnd \/ Host \/ HostEnd \/ Comment \/ HiddenHost
       \/ CommentEnd \/ Send

Owers == {}
Busy(o) == FALSE
OwedBy(o) == FALSE

Found ==
    \A i \in DOMAIN hosts :
        hosts[i].closed =>
            P!Found(hosts[i].out = "found", hosts[i].doubted, hosts[i].cut, hosts[i].hid)
NeverSureAndWrong ==
    \A i \in DOMAIN hosts : P!NeverSureAndWrong(hosts[i].out = "found", hosts[i].doubted)
SaidSplit == \A i \in DOMAIN hosts : P!Split(hosts[i].out = "split", hosts[i].cut)
Hidden == \A i \in DOMAIN hosts : P!Hidden(hosts[i].out # "", hosts[i].hid)
Safe == P!Safe(said.safe, said.outside)
====
