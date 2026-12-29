# DESIGN.md — invoice-agent

Direction **C "Case File"** (phase 3.5, decided 2026-11-10; rationale in `docs/decisions.md`).
Reference canvas (private): https://claude.ai/artifact/KzzVogMqmcH6MgwDzg9pFP. The boards to build from are "C · Case File — Inbox" and "C · Case File — Review".

## Thesis
Each invoice is a *case*, read top to bottom like a short report: what was proposed, the evidence, how the action was set, what the agent thinks, your decision, the audit chain. Narrative over density; one column of reading width; the PDF is a side panel, not the main stage. On wide windows (≥ 900 CSS px) it docks on the right without covering the case: the case stays readable and scrollable beside it, a vertical handle resizes it (drag, or arrows/Home/End; 360 px to 80% of the window; Narrow / Half / Wide presets), and the width is remembered per browser. Narrower windows, including a desktop at high zoom, open it full screen as a modal. "Open the PDF in a new tab" is always there (#38).

## Palette
| Token | Hex | Use |
|---|---|---|
| `ground` | `#FFFFFF` | page background |
| `tint` | `#F4F5F9` | cards at rest, closed cases, audit stamps |
| `ink` | `#14161F` | text |
| `muted` | `#545A6D` | secondary text (≥ 4.5:1 on ground and tint) |
| `rule` | `#E2E4EC` | borders, dividers |
| `accent` | `#3346D3` | links, focus ring, audit chain dots |
| `approve` / `approve-bg` | `#2450C8` / `#E7ECFB` | Approve action |
| `clarify` / `clarify-bg` | `#9A4D00` / `#FBEBD9` | Clarify action, warning banners (text `#5E2F00`) |
| `block` / `block-bg` | `#B42318` / `#FBE4E1` | Block action, suspicious evidence |

Action colours are never the only signal: every badge also carries its word (Block / Clarify / Approve).

## Type
- Display / headings: **Space Grotesk** 600 — 44/1.08 (verdict headline, 34 on phones), 40/1.1 (page title), 22 (section), 17–20 (case title).
- Body: **Public Sans** 400/500/600 — 16/1.55; small 14–15.
- Data (IDs, IBANs, amounts, hashes, timestamps): **JetBrains Mono** 400/500 — 13–14.
- All three are SIL OFL 1.1 (Google Fonts), free for this use.

## Layout and spacing
- Spacing scale (px): 4, 8, 12, 16, 24, 32, 48, 72. Section gap 48.
- Reading measure: `max-width: 760px` for the case column; inbox list `max-width: 1040px`.
- Radius 12px (cards, buttons, inputs); pills 999px.
- Touch targets ≥ 44px (decision buttons 48px). Fluid flex-wrap layouts, no horizontal page scroll; data tables, if any, live inside `overflow-x: auto`.

## Signature elements
1. **Case card** (inbox): action pill · vendor + mono ID · one-sentence plain-language summary · total + status. Closed cases sit on `tint`.
2. **Evidence pair**: "On the invoice" (on `block-bg`) next to "In our vendor record" (on `tint`), plus the quoted suspicious text with its rule ID.
3. **Gate line**: `Rule checks: X → Agent: Y → Proposed: max(X, Y)`, with the sentence "The agent can raise the action but never lower it below what the rules require."
4. **Audit chain**: vertical timeline of stamps (actor · event · time · `#hash ← #prev`), the pending reviewer step greyed until decided.
5. **Verdict band** (#67, variant A "Action band"; canvas https://claude.ai/artifact/GCrUB6jbuzXXsTvJ9Jq2Sk): the top of a case sits on the action's background (`block-bg` / `clarify-bg` / `approve-bg`), radius 12, 6px left rule in the action colour, padding 24 (16 on phones). Eyebrow: action icon + "Proposed action · Block" (· status once closed), Public Sans 600 14 caps +0.08em in the action colour (`clarify-text` for Clarify). Headline Space Grotesk 600 44/1.08 (34 on phones), meaning sentence in ink. Contrast of every band text pair is unit-tested on the real tokens.
6. **Chain mark** (#67, variant B): three 10px nodes joined by lines, read → check → decide, 2px `accent` stroke, the last one filled (the human decision), before the wordmark on every screen size; decorative (`aria-hidden`). The favicon (`public/favicon.svg`) is the same chain.
7. **Case steps** (#71, trace direction A with the "Refused" row from C; canvas https://claude.ai/artifact/MFBrpsYDUWUsotUC7VSSDF): the section "How the agent got here", after the agent's reading, only when the agent ran. Chips on `tint` (pill, mono 13): tool calls of the limit · time · tokens · cost. Then a numbered list like the evidence list: 28px number circles on `tint`, the rules step and the decision tinted in their action colours, a refused reference on `block-bg` with "Refused ·" in `block`. Each step: a plain-language title (600), the backend's summary in `muted` 15, the record line in mono 13 (tool · ms · ref). A tool step opens its detail (asked · returned · cited) in a `tint` box, one open at a time; the toggle is a 44px target. Old runs without timings say so once.
8. **Threat table** (evaluation page, #74, direction C "Evidence ledger"; same canvas): one row per anomaly type in a radius-12 box (cases · rules · agent + gate · never approved), every ✓/✗ with its word (a miss names the action chosen, in `block`), the three layer numbers on `tint` tiles, known limits below. On phones each threat becomes a card. Exception to the copy rules: real model names are shown on this page only, in the model comparison.

9. **Band + ledger** (spend by vendor, #81, direction D; canvas https://claude.ai/artifact/PcsydAmNwyra4nXhBZLysV, row "D · Hybrid"): `max-width: 1040px`, top to bottom:
   - Title, the synthetic-data line and a Period select (no currency select).
   - Verdict band in the block variant (element 5): eyebrow "Stopped by the checks · N invoices", headline "€X not paid" (one line per currency, never converted), then one sentence built from the flag counts in `flagTitle` wording ("bank account changed (1), …"). Zero blocked: the approve variant, "Nothing blocked".
   - Three status tiles on `approve-bg` / `clarify-bg` / `block-bg`: label · share (single currency only), amount in mono, invoice count; waiting splits "N to approve, N to clarify". Then the sentence naming invoices not counted and why.
   - Blocked invoices: numbered list like the evidence list (28px circles on `block-bg`), each row a link to its review page: `flagTitle` · vendor, amount, plain-language detail in `muted`, then `flag_code · invoice number · date` in mono 13.
   - Ledger: header row on `tint`, then one link per vendor (whole row, ≥ 44px): name + mono VAT · country, invoices, approved, waiting (`clarify-text`), blocked (`block`), total, split bar + share. Top 8, then "Show N more vendors (€total)". At ≤ 760px each row becomes a card: name, VAT · count and total, split bar, one text line "€18.4k approved · €2.3k waiting · €9.9k blocked".
   - By month: stacked columns with a legend and a "Show as a table" toggle; the vendor page has the same chart, smaller.
   - Chart and split-bar colours: approved `approve` #2450C8, waiting `clarify` #9A4D00, blocked a 135° stripe of `block` #B42318 and #E8968C (blue and red have almost the same luminance, so the stripe is what separates them). Segments 2px apart with radius 2, at least 6px wide; zero segments are not drawn. Every colour also has its word next to it.
10. **Bank change check** (#90, direction B "Two numbers" with the call log of C; canvas https://claude.ai/artifact/HaRm22GwFuDPNNsGdgVD9C): a section "Before paying: call the vendor" between the trace and "Your decision", only when the proposal carries an IBAN flag. Top to bottom:
   - "Who to call": two cards side by side (stacked at ≤ 560px), radius 12. Left on `block-bg`, eyebrow "On the invoice · don't use" in `block`: the account the invoice asks for in mono, and the line "Never call a number printed on the invoice." Right on `tint` with a 2px `approve` border, eyebrow "In our vendor record · call this": vendor name, the record phone in mono 24 (a `tel:` link, ≥ 44px), its label and "on file since", then the current account in mono 13.
   - "What did the vendor say?": three outcome buttons, 88px tall, each a word plus its consequence: "Yes, we changed bank" on `approve-bg` (Approve becomes possible), "No, that's not us" on `block-bg` (the proposal becomes Block · attempted fraud), "No answer" on `tint` (stays on hold). Then a note field (required for "Yes": who confirmed), the demo token field and "Log the call".
   - Call log: vertical timeline, 2px `rule` line, 12px dots in the outcome colour; each entry "Called +39 02 5550 1847 (record): no answer" with actor · time in mono 13 and the note in `muted`. Under it: "The number is fixed to the vendor record; it cannot be typed in."
   - After a decisive call the outcome buttons go; a band states the result ("Confirmed by phone: Approve is possible" on `approve-bg`, "Attempted fraud: the vendor did not change bank" on `block-bg`).
   - The decision panel reflects the hold: while open, Approve is a dashed, disabled choice "Approve · needs the call"; after a denial, "Approve · vendor denied the change". Clarify and Block stay active.
11. **Share page** (#95, option B of the share mockups; canvas https://claude.ai/artifact/NMZkNr8K9cpKC8f5e37ep1): a row at the top of "How it's tested", 1px `accent` border, radius 12, at most 420px wide: the QR in small, "Share invoice-agent" (600), "QR code or link" in `muted` 13, chevron. It opens a full-screen modal on `accent` with white text: close at the top left, the app name (Space Grotesk 34, 28 on short windows), the QR in `ink` on a white 298px card with a 4-module quiet zone, "Point the camera at the code" and the address, then Share (white, `accent` text) over Copy link (outline). Without a native share sheet Share is not drawn and Copy link takes the white style. Result line above the buttons: "Link copied", or on failure the whole link is shown and selected. A phone on its side puts the code left and the rest right; on short windows the code shrinks first, so nothing scrolls.

## Motion
| Token | Value | Applies to |
|---|---|---|
| `dur-fast` | 120ms | hover/press colour, focus ring |
| `dur-base` | 180ms | decision button selected state, drawer toggle |
| `dur-slow` | 260ms | new audit stamp appearing (opacity + 8px translate) |
| `ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | everything entering or changing |
| `ease-in-out` | `cubic-bezier(0.65, 0, 0.35, 1)` | drawer slide only (never while resizing: the width follows the pointer with no transition) |

A case step's detail opens over `dur-move` (180ms, `ease-out`, height + opacity; 0 with reduced motion); nothing else in the trace moves. The share page fades in over `dur-move` (180ms, `ease-out`; 0 with reduced motion). The verdict band's tint fades in from `ground` over `dur-move` (180ms, `ease-out`; 0 with reduced motion). Never animated: the inbox list on load, the verdict headline, amounts, the waking/budget banners. Nothing scales from 0. `prefers-reduced-motion`: durations drop to 0 except colour changes.

## States that every screen must show
- Server waking up (Render free tier, ~30 s): status banner, content stays readable.
- Demo budget used up: uploads paused until 00:00 UTC, existing cases fully reviewable.
- Empty inbox, extraction failed, loading a case.

## Copy rules
Plain language first, rule IDs second. No model names in the UI, except the model comparison on the evaluation page (#74). Every screen states that the data is synthetic.
