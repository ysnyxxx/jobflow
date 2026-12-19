# JobFlow Design System

This document records the visual system behind JobFlow and the reasoning for each decision. It was produced with the `design-system` skill from [affaan-m/ECC](https://github.com/affaan-m/ECC) (audit and AI-slop check), and its accessibility rules follow that repo's `accessibility` skill (WCAG 2.2 AA). Token values live in [`design-tokens.json`](design-tokens.json) and are implemented as CSS custom properties in [`src/app/globals.css`](src/app/globals.css).

## Direction: ink & paper

JobFlow is a tool people open daily to make decisions, so the UI should feel calm, dense enough to scan, and clearly not a template. The palette is a warm, paper-like neutral with near-black **ink** for primary actions and **one accent** (burnt orange) for links, focus and the chart. Status is the only place hue is used for meaning.

## Decisions and rationale

| Decision | Why |
| --- | --- |
| **Semantic tokens only** (`bg-surface`, `text-muted`, `border-line` …) | Components never name a raw colour, so light and dark themes come from one set of class names and the palette can change in one file. |
| **Ink primary instead of indigo** | Indigo/purple is the most common default in generated UIs (flagged by the slop check). A black primary reads as a confident tool and leaves room for status colours to stand out. |
| **Single accent, burnt orange** | One accent keeps attention where it matters: links, focus, and the one chart series. It is distinct from every status hue except a loose relation to Interview's amber, and it is never used to mean a status. |
| **Status colours are identity, not rank** | Each stage keeps a fixed hue (stone, sky, violet, amber, emerald, cyan, rose) and always appears with its text label, so colour is never the only signal. |
| **Monochrome score badges** | A score is a magnitude, not a category. Emphasis comes from fill (ink for ≥ 4.5, a quiet fill for ≥ 3.5, outline otherwise) and the number is set in mono. |
| **Bricolage Grotesque for display** | A plain sans stack has no personality (slop check). A characterful grotesque on titles and KPI numbers gives the product a voice. Inter stays for body text, where legibility wins. |
| **JetBrains Mono for data** | Req IDs, scores and counts align and read as data. |
| **Radius scale 4 / 6 / 8px** | The previous `rounded-2xl` everywhere made a dashboard look like a landing page. Smaller radii read as precise; pills are kept only for status tags. |
| **Borders over shadows** | Panels are separated by 1px lines. Shadows are reserved for things that float: toasts, tooltips, the dialog. |
| **No glass or blur** | The translucent blurred navbar and dialog backdrop had no function. The navbar is now solid, and the dialog backdrop is a plain 50% scrim. |
| **KPI strip as one panel** | Four separate floating cards became one bordered strip with hairline dividers: a calmer hero-number pattern with less chrome. |
| **4px spacing grid** | Off-grid values (`p-3.5`, `gap-2.5`, `text-[11px]`) were removed. |
| **Class-based dark mode with Light / Dark / System** | Dark mode is designed, not inverted: each token has its own dark value, checked against the dark surface. An inline script sets the theme before first paint (no flash), and transitions are paused during a switch so the page changes at once. |

## Accessibility checks

- **Text contrast** (computed, not eyeballed): every text token is ≥ 4.5:1 on every surface it is used on, in both themes. See the `contrast` notes in `design-tokens.json`. The old `slate-400` text (2.6:1) on dates, chip counts and empty slots is gone.
- **Control boundaries:** inputs and selects use `line-strong` (≥ 3:1). Decorative dividers use `line`.
- **Focus:** one `focus-ring` utility everywhere, a 2px accent outline with a 2px offset (≥ 5:1 against every surface).
- **Targets:** controls are 28 to 36px tall. The toast close button grew from 20px to 24px (SC 2.5.8).
- **Not colour-only:** status shows label and dot; toast kind shows an icon and the message; form errors show text, not just a red border.
- **Dialog:** native `<dialog>` with focus trapping, Escape to close and focus returned on close. Buttons with only an icon have `aria-label`s. The chart has a screen-reader table.
- **Motion:** entrance animations only, removed under `prefers-reduced-motion`.

## Audit: before and after

Scored 0 to 10 on the skill's ten dimensions.

| Dimension | Before | After | Change |
| --- | --- | --- | --- |
| Color consistency | 7 | 9 | Semantic tokens; chart reads token values |
| Typography hierarchy | 6 | 8 | Display face for h1/h2 and numbers, mono for data |
| Spacing rhythm | 7 | 9 | Off-grid values removed |
| Component consistency | 8 | 9 | Shared button, input and icon-button primitives; one focus style |
| Responsive | 8 | 8 | Unchanged (fixed earlier) |
| Dark mode | 0 | 8 | Full token-based dark theme with a toggle |
| Animation | 8 | 9 | No flash on theme switch; reduced-motion respected |
| Accessibility | 6 | 9 | Contrast and target-size failures fixed |
| Information density | 8 | 8 | KPI strip is calmer |
| Polish | 7 | 8 | Consistent hover and transition states |

**AI-slop check, after:** no gradients, no purple-to-blue default, no glassmorphism, radii scaled to their role, no scroll animations, a typeface with character.

**Known gaps:**
- The chart's colours are mirrored in `StatusChart.tsx`, because SVG presentation attributes are set from JS. Keep them in sync with the tokens.
- The status palette uses Tailwind hues directly rather than tokens.
- Reflow at 400% zoom has not been audited.
- The skill's "research 3 competitor sites" step was not run.
