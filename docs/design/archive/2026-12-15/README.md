# Landing-page prototypes retired on 2026-12-15

Round 1 of the landing-page clarity work explored three directions. The user chose **Demo**, a split
hero with a cursor walkthrough of the real flow, and asked for another round of it. The other two
left the picker, and their screenshots are kept here for later A/B tests.

| Variant | Direction | Why it left |
| --- | --- | --- |
| Plain | Explains in order: the h1 names the product, the real proofs page runs off the first screen, then three steps, the citations and a close | The user preferred seeing the product work over reading about it |
| Evidence | The diff and the post it became, joined by leader lines that light in turn; then the four checks a draft passes | Same; its citation figure lives on as a section of Demo |

Files: `<variant>-landing.png` (first screen at 1440), `-landing-full.png` (whole page at 1440),
`-landing-390.png` (whole page at 390), `evidence-landing-hover.png` (a footnote pointed at).

## Round 2: three riffs on Demo

Same content and walkthrough; the taste skill's `pick.mjs` dealt the background grounds, and the amber accent had a different
job in each. The user took **Glow's light plus Margin's highlighter, without the dots** into the final page.

| Variant | Grounds | Accent | Outcome |
| --- | --- | --- | --- |
| Glow | topglow hero, field behind the citations, tinted close band | light: soft amber icon chips, a lit dot on labels | Kept: its light and grounds, with the band edges softened |
| Grain | amber-tinted grainy field hero, mist behind the questions, sand close band | material: white icons on solid amber tiles | Left: the peach-pink field and the solid tiles were the loudest |
| Margin | dots in the hero margins, dusk behind "What it reads", tinted close band | ink: a highlighter drawn under the key phrase, bare amber icons | Kept: the highlighter. Left: the dot grid |

Files: `round2-<variant>-landing.png` (first screen at 1440) and `round2-<variant>-landing-full.png` (whole page).

## Compose page, round 1: how moments relate to the sentence

Built on fixtures in the merged API's shapes (activity by day, activity summary, request history).

| Variant | Direction | Outcome |
| --- | --- | --- |
| Tray | The sentence leads; the range's moments appear ticked under it, housekeeping folded away; sends exactly the ticked moments | Kept for round 2 |
| Board | Moments lead; seven day columns of cards to pick from, a composer bar reads the pick back | Kept for round 2: make it dead simple to navigate, give it motion |
| Ledger | The sentence stays the only control; a side panel previews what the range will read; sends a date range | Left: it can show the moments but not leave one out |

Files: `compose-ledger-dashboard*.png` (default, this week, an empty repository) and the round-1 first screens of Tray and Board.

## Compose page, round 2

| Variant | Direction | Outcome |
| --- | --- | --- |
| Board | The week as a calendar of day tiles; picks collect as chips in a bar that reads them back and drafts. Guided: one instruction, a "start with all of this week's work" shortcut, picks survive switching weeks; a picked chip flies from its card into the bar | **Promoted** as the compose page (with round 1's full-week calendar restored) |
| Tray | The sentence leads; the range's moments sit ticked under it, housekeeping folded away | Runner-up: kept here for A/B tests |

Also in this round: the sidebar's coloured status dots were replaced by status in words and the formats asked for
(ink once signed). Files: `compose-round2-<variant>-dashboard*.png`.
