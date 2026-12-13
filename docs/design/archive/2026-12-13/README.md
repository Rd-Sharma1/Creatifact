# Design archive — 2026-12-13

Screenshots of prototype directions that left the picker, kept for later A/B tests
against the final design. Captured from `/prototypes` at 1440×900 with real fonts and
each variant's original palette, except Glass, which is shown on the Midnight and
Ultraviolet presets it would ship with.

| Variant | Direction | Why it left | Screens |
| --- | --- | --- | --- |
| Refined | Today's charcoal/amber identity with cards and drop shadows | Replaced by **Glass**: same layout, glass material instead of heavy shadows | [landing](refined-landing.png) · [dashboard](refined-dashboard.png) · [request](refined-request.png) |
| Studio | Dense, keyboard-first list → three-pane review (Linear-like) | Not chosen in round 2; Quiet and Journal were preferred | [landing](studio-landing.png) · [dashboard](studio-dashboard.png) · [request](studio-request.png) |
| Composer | Chat-style "what do you want to share?" thread with post previews | Rejected in round 2 | [landing](composer-landing.png) · [dashboard](composer-dashboard.png) · [request](composer-request.png) |
| **Glass** (runner-up) | Refined's layout as translucent glass over ambient light; dark (Midnight) and light (Ultraviolet) presets | Runner-up to Desk. Kept for the A/B test: same flow as today, new material | Midnight: [landing](glass-midnight-landing.png) · [dashboard](glass-midnight-dashboard.png) · [request](glass-midnight-request.png) — Ultraviolet: [landing](glass-ultraviolet-landing.png) · [dashboard](glass-ultraviolet-dashboard.png) · [request](glass-ultraviolet-request.png) |
| Desk on Sage | The chosen Desk direction on the Sage palette | Paper was chosen: Sage's green primary collides with success/additions green | [landing](desk-sage-landing.png) · [dashboard](desk-sage-dashboard.png) · [request](desk-sage-request.png) |

These are prototype screenshots with simulated data. The promoted Desk (Paper) runs on the
real API; its moment timeline, recent requests and commit counts wait on
[the activity endpoints contract](../../../contracts/desk-activity-api.md).

## Winner — Desk on Paper (shipped)

The promoted design, captured from the real pages with the API answered by fixtures. This is
the "A" side for later A/B tests against Glass.

[landing](desk-paper-landing.png) · [dashboard](desk-paper-dashboard.png) · [request](desk-paper-request.png) · [request, signed](desk-paper-request-signed.png)

When a final design is promoted, add the runner-up here the same way before the
prototype surface is deleted.
