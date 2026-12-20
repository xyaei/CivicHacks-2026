# BailLens command-bar and palette research

Research date: 2026-12-19. Scope: two UI questions for the public BailLens dashboard. Product identity stays the same: public bail data, maps, crime categories, judge lookup, and the audit feed. This document is research. No application code was changed. No prototypes were built.

Primary sources: this repository’s frontend source and theme files; official design-system documentation from Microsoft Fluent 2, Apple Human Interface Guidelines, Material Design 3, IBM Carbon, GOV.UK Design System, and USWDS; W3C WCAG 2.2 and WAI-ARIA APG; Tailwind CSS color documentation.

Contrast ratios in this note were computed from the WCAG relative-luminance formula against the cited hex values. Tailwind 4 default gray tokens are published as OKLCH on the Tailwind colors page; hex approximations used for those utilities are conversions of those OKLCH values.

---

## 1. Date, scope, and the two questions

BailLens is a public bail-accountability dashboard. The live production layout is a long stacked page. A development prototype (variant F) already tries a viewport-locked command-bar layout, and that bar is too thin to serve as the primary control surface.

The user asked two questions:

1. How can the dashboard be remade so the UI revolves around a command bar that is substantial enough to be the primary control surface, without becoming a tall stacked header that forces page scrolling?
2. Which color-palette swaps would make a civic data dashboard feel more finished than the current white/gray UI, including concrete example palettes with named colors and hex values?

---

## 2. Current BailLens UI facts from the repo

### 2.1 Production dashboard

In production (`import.meta.env.DEV` is false), `frontend/src/app/App.tsx` renders a vertically scrolling page:

1. `Navigation` — white bar, BailLens mark, Public Dashboard, AI Assistant, Judge Login, language menu (`frontend/src/app/components/Navigation.tsx` lines 26–86).
2. Page title and subtitle (`App.tsx` lines 102–108).
3. `FilterBar` — labeled State, Date range, and Crime selects, plus Reset and dismissible filter chips (`frontend/src/app/components/FilterBar.tsx` lines 54–157).
4. `MetricsBar` — four cards: total cases, median bail, mean bail, most common crime (`frontend/src/app/components/MetricsBar.tsx` lines 88–93).
5. `BailHeatmap` — maps and location × charge grid (`frontend/src/app/components/BailHeatmap.tsx`).
6. `BailDistribution` — bail histogram and crime-category bars (`frontend/src/app/components/BailDistribution.tsx`).
7. `JudgesSection` — judge typeahead and comparison (`frontend/src/app/components/JudgesSection.tsx`).
8. `SolanaAuditFeed` — right sidebar on large screens (`App.tsx` lines 161–163; `frontend/src/app/components/SolanaAuditFeed.tsx`).

The page canvas is `bg-gray-100`. Cards are `bg-white` with `border-gray-300`. Body text is `text-gray-900` / `text-gray-600`. The content column is capped at `max-w-[1440px]` with `px-4 py-6` (`App.tsx` lines 68, 98).

### 2.2 Development prototype F

In development, `App.tsx` locks the shell to `h-screen overflow-hidden` and mounts `DashboardPrototype` (`App.tsx` lines 68, 80–96). Variant F is labeled “Thin command bar” (`frontend/src/app/prototype/PrototypeSwitcher.tsx` lines 3–7).

Variant F (`frontend/src/app/prototype/DashboardPrototype.tsx` lines 279–304):

- Locks `html`/`body` overflow (`useLockPageScroll`, lines 37–50).
- Uses `h-[calc(100vh-73px)]` so the existing Navigation remains above the prototype.
- Puts filters, inline metrics, and Map / Crimes / Judges / Records tabs in **one** `flex-wrap` row: `border-b border-gray-300 bg-white px-4 py-2`.
- Compact selects use `px-2 py-1.5 text-sm` and have **no visible labels** (`CompactFilters`, lines 58–98). Production `FilterBar` does show labels (`FilterBar.tsx` lines 61–107).
- Inline metrics show cases, median, and mean only. Most-common-crime is omitted (`InlineMetrics`, lines 101–115).
- Tabs are plain `<button>` elements with an underline for the active tab. They have no `tablist` / `tab` / `tabpanel` roles (lines 287–296). A repo search of `frontend/src/app` found ARIA roles on the judge combobox and map `role="img"`, and no tab or toolbar roles.
- The stage fills the rest of the viewport (`min-h-0 flex-1 overflow-hidden p-3`).

The thinness problem is structural. One wrapping row has to hold three unlabeled selects, Reset, three metrics, four tabs, and a prototype badge. `py-2` plus `text-sm` controls leaves little room for labels, 24×24 CSS-pixel targets, or grouping.

### 2.3 Theme tokens versus live classes

`frontend/src/styles/theme.css` defines a token set that the live dashboard mostly ignores:

| Token | Value in `:root` |
|---|---|
| `--background` | `#ffffff` |
| `--foreground` | `oklch(0.145 0 0)` |
| `--card` | `#ffffff` |
| `--primary` | `#030213` |
| `--muted` | `#ececf0` |
| `--muted-foreground` | `#717182` |
| `--border` | `rgba(0, 0, 0, 0.1)` |
| `--chart-1` … `--chart-5` | orange / teal / navy / gold / amber OKLCH values |

`theme.css` lines 3–41. Live components instead use Tailwind `bg-gray-100`, `bg-white`, `border-gray-300`, `text-gray-900`, `text-gray-600`, and blue fills.

Hardcoded visualization colors in source:

| Use | Hex | File |
|---|---|---|
| Heatmap / choropleth no-data | `#f3f4f6` or `#e5e7eb` | `BailHeatmap.tsx` lines 163, 812 |
| Heatmap sequential blues | `#dbeafe`, `#bfdbfe`, `#93c5fd`, `#60a5fa`, `#3b82f6`, `#2563eb` | `BailHeatmap.tsx` lines 164–169, 178–183 |
| Heatmap label ink | `#111827` below $10K; `#ffffff` at $10K+ | `BailHeatmap.tsx` lines 172–175 |
| Distribution bar ramp | `#93c5fd` … `#1e40af` | `BailDistribution.tsx` line 15 |
| Chart grid / axes | `#e5e7eb`, `#d1d5db`, tick `#374151` | `BailDistribution.tsx` lines 123–136 |
| Map region stroke | `#ffffff` | `ChoroplethMap.tsx` line 41 |

Tailwind 4 documents default gray tokens as OKLCH (`https://tailwindcss.com/docs/colors`). Converted approximations used below: `gray-100` ≈ `#f1f5f9`, `gray-300` ≈ `#cad5e2`, `gray-500` ≈ `#62748e`, `gray-600` ≈ `#45556c`, `gray-900` ≈ `#0f172b`.

---

## 3. Command-bar research

### 3.1 What a command-bar-centered dashboard needs

Official systems split the top of an application into distinct jobs. Combining those jobs into one thin strip is what makes variant F feel cramped.

**Identity and global utilities.** Carbon’s UI shell header “is the foundation for navigating and orienting your user,” spans the full viewport width, and stays persistent. Left-to-right moves from product identity to global utilities ([Carbon UI shell header guidelines](https://www.carbondesignsystem.com/building-blocks/core/components/ui-shell-header/guidelines)). USWDS describes a header as the control that “helps users identify where they are and provides a quick, organized way to reach the main sections” ([USWDS Header](https://designsystem.digital.gov/components/header/)). GOV.UK separates a generic identity header from service navigation, and says navigation links belong in Service navigation rather than in the identity header ([GOV.UK generic header](https://design-system.service.gov.uk/components/generic-header/); [GOV.UK service navigation](https://design-system.service.gov.uk/components/service-navigation/)).

**Page identity and a few essential actions.** Material 3 app bars “focus on describing the current page and provide 1–2 essential actions.” Frequent page actions belong in a toolbar ([Material app bars overview](https://m3.material.io/components/app-bars/overview); [Material app bars guidelines](https://m3.material.io/components/app-bars/guidelines)).

**Frequent commands for the current view.** Fluent 2: “A toolbar gives access to frequently used actions related to someone’s current view or task.” Toolbars support the main task and should sit where people need them, typically pinned to the top of the work surface ([Fluent 2 Toolbar usage](https://fluent2.microsoft.design/components/web/react/core/toolbar/usage/)). Material 3 toolbars “display frequently used actions relevant to the current page” and can hold buttons, icon buttons, and text fields ([Material toolbars guidelines](https://m3.material.io/components/toolbars/guidelines)). Apple: a toolbar “provides convenient access to frequently used commands, controls, navigation, and search” and contains the view title, navigation controls, and actions ([Apple HIG Toolbars](https://developer.apple.com/design/human-interface-guidelines/toolbars)).

**Filters as first-class commands.** Carbon’s data-table toolbar “gives a location for primary buttons, search, filtering, table display settings, and other utilities” and is reserved for global table actions such as complex filters ([Carbon data table guidelines](https://www.carbondesignsystem.com/building-blocks/core/components/data-table/guidelines)). Material filter chips “help people … filter content” and can sit with search; a chip that opens a menu must make the whole chip the target ([Material chips guidelines](https://m3.material.io/components/chips/guidelines)).

**View switching.** Apple distinguishes a toolbar from a tab bar: a tab bar “is specifically for navigating between areas of an app.” On iPadOS, a toolbar and a tab bar “can coexist in the same horizontal space at the top of the view,” which keeps the full window width available for content ([Apple HIG Toolbars](https://developer.apple.com/design/human-interface-guidelines/toolbars)). WAI-ARIA tabs are “a set of layered sections of content … that display one panel of content at a time,” with the tab list usually along the top edge of the panel ([WAI-ARIA Tabs](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/)).

A command-bar-centered BailLens dashboard therefore needs three persistent jobs, grouped rather than mashed together:

1. **Who / where:** BailLens identity, language, AI assistant, judge login.
2. **What slice of the data:** state, date range, crime, reset, active-filter chips, and the summary metrics that describe that slice.
3. **Which stage:** Map, Crimes, Judges, Records.

The rest of the viewport is the stage.

### 3.2 Height and density guidance

Official heights cluster around **48 px** and **64 px** for a single control row, and around **112 px** when a bar must carry a larger headline.

| Source | Measurement | Implication |
|---|---|---|
| Carbon UI shell header | Height **48 px**; header actions **48 × 48** ([Carbon UI shell header specs](https://www.carbondesignsystem.com/building-blocks/core/components/ui-shell-header/specifications)) | Identity row can stay compact if it only holds name and utilities. |
| Carbon data-table toolbar | Large toolbar **48 px**, paired with large / extra-large rows; small toolbar **32 px** only with small rows. Toolbar height should match table row height ([Carbon data table specs](https://www.carbondesignsystem.com/building-blocks/core/components/data-table/specifications); [guidelines](https://www.carbondesignsystem.com/building-blocks/core/components/data-table/guidelines)) | A 32 px bar is a dense-table accessory. BailLens filters and tabs need the large pairing. |
| Material 3 toolbar | Default toolbar height **64 dp**; minimum **48 × 48 dp** target; minimum **16 dp** edge padding ([Material toolbar specs](https://m3.material.io/components/toolbars/specs); [guidelines](https://m3.material.io/components/toolbars/guidelines)) | A substantial command row is closer to 64 px than to a `py-2` strip. |
| Material 3 app bar | Small app bar is the dense / scrolled variant. Medium flexible baseline height is **112 dp**. Guidelines: “Always use the default height of the app bar” and “Don’t make an app bar shorter than its default height” ([Material app bar specs](https://m3.material.io/components/app-bars/specs); [guidelines](https://m3.material.io/components/app-bars/guidelines)) | Shrinking chrome below the control’s default height fights the spec. Large 112–152 dp title bars are the stacked-header pattern to avoid. |
| Fluent 2 | Toolbar “will grow to fit its parent container but will never wrap onto a second line.” Overflow becomes a menu. Spacing base unit is 4 px; web/iOS minimum touch target **44 × 44** ([Fluent Toolbar](https://fluent2.microsoft.design/components/web/react/core/toolbar/usage/); [Fluent Layout](https://fluent2.microsoft.design/layout/)) | Wrapping is the failure mode of variant F’s `flex-wrap` row. |
| Apple HIG | Default control size **44 × 44 pt** on iOS/iPadOS; minimum **28 × 28 pt**. Aim for at most three toolbar groups ([Apple Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility); [Apple Toolbars](https://developer.apple.com/design/human-interface-guidelines/toolbars)) | Four unlabeled selects plus metrics plus tabs exceed a comfortable group count. |
| WCAG 2.2 SC 2.5.8 | Pointer targets at least **24 × 24 CSS pixels**, or equivalent spacing ([Understanding 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)) | Variant F tabs use `px-3 py-1 text-sm`, which is tight against this floor. |

**Recommended BailLens chrome budget (desktop):**

- Identity header: **48–56 px** (Carbon header height, slightly taller if the BailLens mark stays 32 px).
- Command surface: **64–80 px** if filters, metrics, and tabs share one row on a wide viewport; **96–112 px** if the command surface uses two locked rows (filters + metrics, then tabs).
- Combined chrome: about **112–136 px**. On a 900 px-tall viewport that leaves roughly 760–790 px for the stage.

That is taller than variant F’s `py-2` row, and shorter than the current production stack of Navigation + title + FilterBar + four metric cards. Two locked rows are still a command surface. A third row of metric cards, or a page title block, is the stacked header that forces scrolling.

Fluent’s no-wrap rule matters more than squeezing every control onto one line. If the viewport is too narrow for filters, metrics, and tabs, overflow or a second locked row is the official pattern. Wrapping the command bar until it becomes a header is the pattern to avoid.

### 3.3 What belongs in the bar versus the stage

**In the identity header**

- BailLens name and mark.
- Public Dashboard, AI Assistant, Judge Login, language.
- Skip link to the stage (Carbon and USWDS both require a skip / bypass path past persistent navigation) ([Carbon UI shell header guidelines](https://www.carbondesignsystem.com/building-blocks/core/components/ui-shell-header/guidelines); [USWDS Header](https://designsystem.digital.gov/components/header/)).

**In the command bar**

- Labeled State, Date range, and Crime controls. Production already has these labels; variant F dropped them.
- Reset, shown when filters are active.
- Active-filter chips. Production `FilterBar` already uses dismissible chips (`FilterBar.tsx` lines 123–155). Material treats filter chips as the control for narrowing results ([Material chips](https://m3.material.io/components/chips/guidelines)).
- Compact metrics for the current slice: cases, median, mean, and most common crime. These are status for the current command context, like Carbon’s table toolbar sitting above the data.
- Map / Crimes / Judges / Records tabs.
- Optional overflow for Reset or secondary utilities on narrow widths.

**On the stage**

- The map, crime charts, judge lookup, or audit feed for the active tab.
- Map-local controls that act on the current map (state drill-down, Map vs Grid, legend). Those already live inside `BailHeatmap.tsx` (lines 679–778).
- Judge typeahead and comparison charts.
- Record verify controls.
- Empty, loading, and error states for the active view.

**Keep off the command bar**

- The long page title and marketing subtitle. Apple: a toolbar title should be a short phrase; “Don’t title windows with your app name” when the name adds no location information ([Apple HIG Toolbars](https://developer.apple.com/design/human-interface-guidelines/toolbars)). Material app bars should stay brief and avoid too many actions ([Material app bar guidelines](https://m3.material.io/components/app-bars/guidelines)).
- Full metric cards with icons. Those belong on a Crimes or overview stage if they need more room.
- Chart legends that only apply to one visualization.
- Prototype chrome.

Apple’s grouping rule is the practical layout test: leading identity, center commands, trailing persistent actions, and at most three groups ([Apple HIG Toolbars](https://developer.apple.com/design/human-interface-guidelines/toolbars)). Fluent asks for the same grouping with dividers or whitespace ([Fluent Toolbar](https://fluent2.microsoft.design/components/web/react/core/toolbar/usage/)).

### 3.4 How to keep the page from scrolling

Variant F already locks the document and gives the stage `flex-1 min-h-0 overflow-hidden`. That is the right shell. Official sources support keeping toolbars in view while the work surface stays put:

- WCAG 2.2 SC 1.4.10 Reflow exempts “interfaces where it is necessary to keep toolbars in view while manipulating content,” and also maps and data tables, from the two-dimensional scrolling ban. Text inside those regions still has to reflow ([Understanding 1.4.10](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)).
- Material app bars may remain on the page or hide on scroll; a locked dashboard can keep the bar persistent ([Material app bar guidelines](https://m3.material.io/components/app-bars/guidelines)).
- Carbon’s header “can either stay sticky to the top of the browser or scroll away” ([Carbon UI shell header specs](https://www.carbondesignsystem.com/building-blocks/core/components/ui-shell-header/specifications)). For a command-centered dashboard, sticky / locked is the useful choice.

Rules that keep the page from scrolling without trapping content:

1. Lock `html` and `body` overflow only while the dashboard shell is mounted. Variant F already does this.
2. Give the shell `height: 100vh` (or `100dvh`) and a column flex layout: header, command bar, stage.
3. Give the stage `min-height: 0` and `flex: 1`. Without `min-height: 0`, flex children refuse to shrink and the page grows.
4. Let **the stage** scroll internally when a view needs it. Judges lists and the audit feed are vertical reading surfaces. The map can stay fitted.
5. Keep the command bar from wrapping into extra rows as the window narrows. Use overflow, a second locked command row, or a compact filter disclosure.
6. On small screens, WCAG reflow still applies to text. A locked desktop shell can become a short stacked layout below a breakpoint, as long as the command controls remain reachable and text reflows at 320 CSS px width.

WCAG 2.4.11 Focus Not Obscured (Minimum) treats sticky headers and footers as a common way to hide keyboard focus. The focused component must not be entirely hidden by author-created content. Sticky command bars need scroll padding or an equivalent so stage controls remain visible when focused ([Understanding 2.4.11](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html)).

### 3.5 Accessibility

**Toolbar pattern.** A toolbar is “a container for grouping a set of controls.” Use `role="toolbar"` only when the group has three or more controls. Give it `aria-label` or `aria-labelledby`. Tab moves into and out of the toolbar; Left/Right arrows move among controls ([WAI-ARIA Toolbar](https://www.w3.org/WAI/ARIA/apg/patterns/toolbar/)). Fluent repeats the label requirement when more than one toolbar is present ([Fluent Toolbar](https://fluent2.microsoft.design/components/web/react/core/toolbar/usage/)).

Do **not** put the Map / Crimes / Judges / Records tabs inside the same `role="toolbar"` as the filter selects if that would mix tab-list keyboard behavior with toolbar arrow behavior. Tabs have their own pattern: `tablist`, `tab`, `tabpanel`, `aria-selected`, `aria-controls` ([WAI-ARIA Tabs](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/)). A practical split:

- Filter cluster: labeled form controls, optionally grouped.
- Metrics: text, not controls, unless a metric is itself a filter.
- Tabs: `role="tablist"` on the trailing edge.

**Labels.** Production filters have visible labels. Variant F selects do not. Visible labels also help WCAG name requirements and keep the bar readable when values change.

**Targets.** WCAG 2.2 minimum is 24 × 24 CSS px. Material asks for 48 × 48 dp. Apple asks for 44 × 44 pt default. Carbon header actions are 48 × 48. Command-bar controls should meet at least the WCAG floor and preferably the 44–48 px civic / platform targets.

**Keyboard and skip.** Carbon and USWDS both put a skip link before persistent header navigation ([Carbon UI shell header](https://www.carbondesignsystem.com/building-blocks/core/components/ui-shell-header/guidelines); [USWDS Header](https://designsystem.digital.gov/components/header/)).

**Focus visibility.** Carbon focus is a 2 px border and must meet 3:1 contrast ([Carbon color overview](https://www.carbondesignsystem.com/building-blocks/foundations/color/overview)). GOV.UK focus is `#ffdd00` with `#0b0c0c` text ([GOV.UK colour](https://design-system.service.gov.uk/styles/colour/)).

**Maps and charts.** USWDS data-visualization guidance: do not rely on hover alone; provide a text summary and a screen-reader-accessible table; do not use color as the only encoding ([USWDS data visualizations](https://designsystem.digital.gov/components/data-visualizations/)). WCAG 1.4.1 requires a non-color cue when color conveys information ([Understanding 1.4.1](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html)). The current choropleth uses `role="img"` (`ChoroplethMap.tsx` line 30) and hover tooltips.

### 3.6 Recommended structure for BailLens

This is a research recommendation for later prototypes. It is not an implementation.

```
┌──────────────────────────────────────────────────────────────────────────┐
│ Skip to stage                                                            │
│ [mark] BailLens          Public Dashboard   AI   Judge Login   Language  │  48–56 px
├──────────────────────────────────────────────────────────────────────────┤
│ State ▾   Dates ▾   Crime ▾   Reset     5,871 cases  $X median  $Y mean │
│ Most common: …                                          Map Crimes Judges Records │  64–80 px
│ [MA ×] [Last 30 days ×] [Drug ×]                                         │  chips only if needed
├──────────────────────────────────────────────────────────────────────────┤
│                                                                          │
│                         STAGE (map / crimes / judges / records)          │
│                         fills remaining viewport                         │
│                                                                          │
└──────────────────────────────────────────────────────────────────────────┘
```

If a single 64–80 px row cannot hold labeled filters, four metrics, and four tabs at the current desktop width, use **two locked rows** totaling about 96–112 px:

1. Filters + compact metrics.
2. Tabs, full width, as a tab list sitting on the stage edge.

That second row is still part of the command surface. It is the Apple “toolbar and tab bar coexist at the top” pattern, and the WAI-ARIA pattern of tabs along the top of the panel.

Keep from variant F:

- Viewport lock.
- Tabs that replace the whole stage.
- Compact metrics instead of four tall cards.
- Records as a first-class stage, so the audit feed is no longer a permanent sidebar that steals map width.

Restore from production:

- Visible filter labels.
- Most-common-crime metric.
- Active-filter chips.
- i18n strings already in `frontend/src/app/i18n.ts`.

Add for accessibility:

- Tab roles and keyboard behavior.
- Skip link.
- Target sizes at least 24 × 24 CSS px, preferably 44–48 px.
- Overflow instead of wrap.

On a wide desktop, the command bar should feel like the place where the user steers the dashboard. The stage should feel like the work. The current production page makes the user scroll to find the work. Variant F finds the work, then starves the controls.

---

## 4. Color research

### 4.1 Why stark white/gray feels unfinished

The live UI is a near-white canvas (`bg-gray-100`) holding white cards (`bg-white`) with light gray borders (`border-gray-300`) and almost no chromatic accent except default blue chart fills. Several official sources explain why that combination reads as unfinished even when the layout is competent.

**No role separation.** Carbon’s default themes use “subtle shifts in value to organize content into distinct zones.” Layers alternate White and Gray 10 (`#f4f4f4`). Gray 10 as the global background, with White layers on top, is one of the two official light themes ([Carbon color overview](https://www.carbondesignsystem.com/building-blocks/foundations/color/overview)). BailLens already uses a gray canvas and white cards, but the step from Tailwind `gray-100` to white is small, and the cards then sit on more white. The zones do not separate.

**Borders that do not hold.** WCAG 1.4.11 requires 3:1 contrast for visual information needed to identify UI components and states, and for graphical objects required to understand content ([Understanding 1.4.11](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast)). Computed contrast of Tailwind `gray-300` (≈ `#cad5e2`) against white is **1.49:1**. Carbon’s subtle border `#e0e0e0` is likewise decorative; Carbon’s 3:1 input border is `$border-strong` Gray 50 `#8d8d8d` ([Carbon color tokens](https://www.carbondesignsystem.com/building-blocks/foundations/color/tokens)). GOV.UK uses `#0b0c0c` for input borders and `#cecece` only as a general border ([GOV.UK colour](https://design-system.service.gov.uk/styles/colour/)). Light gray hairlines on white cards look like unfinished wireframes.

**Neutrals without a designed ink.** USWDS: “Base is a project’s neutral color, typically some tint of gray, and usually used as the text color throughout.” Primary / secondary / accent then follow a 60/30/10 relationship among non-base colors ([USWDS theme color tokens](https://designsystem.digital.gov/design-tokens/color/theme-tokens/)). GOV.UK text is `#0b0c0c`, secondary text `#484949` ([GOV.UK colour](https://design-system.service.gov.uk/styles/colour/)). Carbon primary text is `#161616`, secondary `#525252` ([Carbon color tokens](https://www.carbondesignsystem.com/building-blocks/foundations/color/tokens)). BailLens body text is acceptable (`gray-900` on white ≈ 17.8:1), but secondary `gray-500` on `gray-100` computes to about **4.35:1**, under the 4.5:1 text minimum.

**Accent used only inside charts.** Apple: use color consistently; if a brand color marks interactivity, using a similar color for noninteractive text is confusing ([Apple HIG Color](https://developer.apple.com/design/human-interface-guidelines/color)). Material assigns primary to high-emphasis actions and surface roles to backgrounds ([Material color roles](https://m3.material.io/styles/color/roles)). In BailLens, blue appears mainly as chart and heatmap fill. Navigation, filters, and tabs stay gray/black. The product has data color and almost no interface color.

**Pure white as the only surface.** USWDS advises: “Avoiding pure black text on a white background helps dyslexia, Irlen Syndrome, light sensitivity, and autism,” and “Start in black and white,” then introduce color to support the message ([USWDS using color](https://designsystem.digital.gov/design-tokens/color/overview/)). A civic dashboard can stay light. It still needs a tinted canvas, a distinct command-bar surface, and a reserved accent.

**Heatmap fills that disappear into the page.** Sequential blues `#dbeafe`, `#bfdbfe`, `#93c5fd`, and `#60a5fa` against white compute to **1.22:1, 1.42:1, 1.80:1, and 2.54:1**. All fail 3:1 non-text contrast. Adjacent regions are separated only by a `#ffffff` stroke (`ChoroplethMap.tsx` line 41), so light counties can vanish into a white map well. `#3b82f6` against white is **3.68:1** and meets 3:1; `#2563eb` is **5.17:1**. White labels on `#3b82f6` are **3.68:1**, which meets large-text / non-text 3:1 and fails 4.5:1 body text. The code switches to white labels at $10K, which is the `#60a5fa` bucket (`BailHeatmap.tsx` lines 167–175); white on `#60a5fa` is **2.54:1** and fails.

### 4.2 Palette roles

Use roles, then assign official named colors to those roles.

| Role | Job | Official analogues |
|---|---|---|
| **Canvas** | Page / stage background behind cards and the map well | Carbon Gray 10 `#f4f4f4`; USWDS `gray-5` `#f0f0f0`; GOV.UK `surface-background` `#f4f8fb` |
| **Surface** | Command bar, cards, menus | Carbon White `#ffffff` on a Gray 10 canvas; GOV.UK `body-background` `#ffffff` |
| **Ink** | Primary text | USWDS `ink` `#1b1b1b`; GOV.UK `text` `#0b0c0c`; Carbon `$text-primary` `#161616` |
| **Ink secondary** | Labels, helper text | USWDS `base-dark` `#565c65`; GOV.UK `secondary-text` `#484949`; Carbon `$text-secondary` `#525252` |
| **Border / outline** | Control boundaries that must be perceivable | Carbon `$border-strong` `#8d8d8d`; GOV.UK `input-border` `#0b0c0c`; Material `outline` for important boundaries, `outline variant` for decorative dividers ([Material color roles](https://m3.material.io/styles/color/roles)) |
| **Accent** | Selected tab, primary action, focus, links | USWDS `primary` `#005ea2`; GOV.UK `brand` `#1d70b8`; Carbon Blue 60 `#0f62fe` |
| **Accent ink** | Text on accent fills | White, after checking 4.5:1 |
| **Data sequential** | Heatmap / choropleth magnitude | Carbon sequential Blue 10–80; USWDS blue grades; GOV.UK blue tints and shades |
| **Data categorical** | Distinct crime categories when more than one series is shown | Carbon categorical sequence starting Purple 70 `#6929c4`, Cyan 50 `#1192e8`, Teal 70 `#005d5d` ([Carbon data-viz palettes](https://www.carbondesignsystem.com/building-blocks/data-visualization/color-palettes)) |
| **Status** | Errors, empty ranges, verified records | GOV.UK `error` `#ca3535`, `success` `#0f7a52`; Carbon alert Red 60 `#da1e28`, Green 60 `#198038` |
| **Focus** | Keyboard focus ring | Carbon `$focus` `#0f62fe`; GOV.UK `focus` `#ffdd00` |

Material’s role system is the cleanest mapping even when BailLens does not adopt Material hex values: surface for backgrounds, on-surface for text, outline for control boundaries, primary for the few high-emphasis actions ([Material color roles](https://m3.material.io/styles/color/roles)).

### 4.3 Contrast constraints

From WCAG 2.2:

- Text: **4.5:1**, or **3:1** for large text (18 pt / 14 pt bold, about 24 px / 18.5 px) ([Understanding 1.4.3](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)).
- UI components and meaningful graphics: **3:1** against adjacent colors. Ratios are thresholds; 2.999:1 fails ([Understanding 1.4.11](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast)).
- Color cannot be the only cue ([Understanding 1.4.1](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html)).

USWDS magic numbers: a grade difference of 50+ meets AA text contrast; grade 50 works against both white and black ([USWDS using color](https://designsystem.digital.gov/design-tokens/color/overview/)). Carbon: graphical elements such as data visualizations require 3:1; White needs Gray 50 or darker for 3:1 ([Carbon color overview](https://www.carbondesignsystem.com/building-blocks/foundations/color/overview)). GOV.UK requires WCAG 2.2 AA for text and interactive elements ([GOV.UK colour](https://design-system.service.gov.uk/styles/colour/)). Apple HIG accessibility uses the same WCAG AA text ratios as guidance ([Apple Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility)).

**Heatmap / choropleth rules for later prototypes**

1. Treat each region fill as a graphical object required to understand the map. Light fills need 3:1 against the map well **or** a 3:1 stroke / label / pattern that carries the same information.
2. Adjacent sequential steps should differ in lightness, not only hue. WCAG 1.4.1 accepts a 3:1 lightness difference as an additional visual distinction.
3. Put numeric or range labels on the map or in a visible table. USWDS asks for a text equivalent and warns against hover-only information.
4. Keep a legend with both swatch and range text. The current legend already pairs color with a dollar range (`BailHeatmap.tsx` lines 178–183).
5. Choose label ink per bucket against the fill, at 4.5:1 for small labels.
6. No-data fills such as `#f3f4f6` or `#e5e7eb` need a border or hatch so empty regions stay visible.

A sequential ramp that starts at a mid tint and ends at a dark shade is more usable than a ramp that starts near white. Carbon’s sequential guidance: in light themes, the darkest color denotes the largest values ([Carbon data-viz palettes](https://www.carbondesignsystem.com/building-blocks/data-visualization/color-palettes)).

### 4.4 Example palettes

Each palette below is assembled from official named colors. Hex values are those published by the owning system. Contrast notes are computed for this research.

#### Palette A — USWDS civic blue (recommended default for a public US dashboard)

Intended use: public accountability, government-adjacent tone, familiar civic blue.

| Role | Name | Hex | Source |
|---|---|---|---|
| Canvas | `gray-5` | `#f0f0f0` | [USWDS system tokens](https://designsystem.digital.gov/design-tokens/color/system-tokens/) |
| Surface | white | `#ffffff` | USWDS grade 0 |
| Command bar | `blue-warm-5` or white | `#ecf1f7` / `#ffffff` | USWDS system tokens |
| Ink | `gray-90` / `ink` | `#1b1b1b` | [USWDS theme tokens](https://designsystem.digital.gov/design-tokens/color/theme-tokens/) |
| Ink secondary | `gray-cool-60` / `base-dark` | `#565c65` | USWDS theme tokens |
| Accent | `blue-60v` / `primary` | `#005ea2` | USWDS theme tokens |
| Accent dark | `blue-warm-70v` / `primary-dark` | `#1a4480` | USWDS theme tokens |
| Strong border | `gray-cool-50` / `base` | `#71767a` | USWDS theme tokens |
| Sequential | `blue-10` … `blue-60v` | `#d9e8f6`, `#aacdec`, `#73b3e7`, `#4f97d1`, `#2378c3`, `#005ea2` | USWDS system / theme tokens |
| Status error | `secondary` | `#d83933` | USWDS theme tokens |

Contrast notes:

- Ink `#1b1b1b` on white: **17.22:1**. Secondary `#565c65` on white: **6.74:1**.
- Accent `#005ea2` on white: **6.72:1**. White on `#005ea2`: **6.72:1**.
- `gray-cool-50` `#71767a` on white: **4.59:1** (usable as secondary text; as a 3:1 border it passes).
- Sequential fills vs white: `blue-10` **1.25:1**, `blue-20` **1.66:1**, `blue-30` **2.25:1**, `blue-40` **3.14:1**, `blue-50` **4.62:1**, `blue-60v` **6.72:1**. Start the visible ramp at `blue-40` or give lighter steps a dark stroke and on-map labels.
- Ink on `blue-30`: **7.65:1**. White on `blue-50`: **4.62:1**.

#### Palette B — GOV.UK functional light

Intended use: high-clarity public service, strong input borders, cool paper canvas. GOV.UK asks its own services to use Sass functions rather than copied hex; BailLens can still use the published values as a civic reference ([GOV.UK colour](https://design-system.service.gov.uk/styles/colour/)).

| Role | Name | Hex |
|---|---|---|
| Canvas / surface background | `surface-background` / `template-background` | `#f4f8fb` |
| Surface | `body-background` | `#ffffff` |
| Ink | `text` | `#0b0c0c` |
| Ink secondary | `secondary-text` | `#484949` |
| Accent | `brand` | `#1d70b8` |
| Link | `link` | `#1a65a6` |
| Input border | `input-border` | `#0b0c0c` |
| Decorative border | `border` | `#cecece` |
| Focus | `focus` | `#ffdd00` |
| Focus text | `focus-text` | `#0b0c0c` |
| Sequential | blue tint-80 → shade-50 | `#d2e2f1`, `#8eb8dc`, `#5694ca`, `#1d70b8`, `#16548a`, `#0f385c` |
| Error | `error` | `#ca3535` |
| Success | `success` | `#0f7a52` |

Contrast notes:

- Text `#0b0c0c` on white: **19.59:1**. Secondary `#484949` on white: **9.03:1**. Secondary on `#f4f8fb`: **8.46:1**.
- Brand `#1d70b8` on white: **5.17:1**. White on brand: **5.17:1**.
- Input border `#0b0c0c` on white: **19.59:1**. Decorative `#cecece` on white: **1.57:1** — keep it for dividers only.
- Sequential vs white: tint-80 **1.32:1**, tint-50 **2.09:1**, tint-25 **3.24:1**, primary **5.17:1**. Same heatmap rule as Palette A: light tints need stroke, label, or a darker starting step.
- Ink on tint-50: **9.36:1**. White on shade-25 `#16548a`: **7.87:1**.

#### Palette C — Carbon Gray 10 enterprise

Intended use: dense dashboard chrome, clear layering, IBM-style data visualization ramps. This is the closest official match to “gray canvas, white work surfaces,” with stronger ink and a real accent.

| Role | Name | Hex | Source |
|---|---|---|---|
| Canvas | Gray 10 / Gray 10 theme `$background` | `#f4f4f4` | [Carbon color overview](https://www.carbondesignsystem.com/building-blocks/foundations/color/overview) |
| Surface | White | `#ffffff` | [Carbon color tokens](https://www.carbondesignsystem.com/building-blocks/foundations/color/tokens) |
| Ink | Gray 100 / `$text-primary` | `#161616` | Carbon tokens |
| Ink secondary | Gray 70 / `$text-secondary` | `#525252` | Carbon tokens |
| Helper | Gray 60 / `$text-helper` | `#6f6f6f` | Carbon tokens |
| Accent | Blue 60 | `#0f62fe` | Carbon tokens |
| Strong border | Gray 50 / `$border-strong` | `#8d8d8d` | Carbon tokens |
| Subtle border | Gray 20 | `#e0e0e0` | Carbon tokens |
| Sequential | Blue 20, 30, 40, 50, 60, 70, 80 | `#d0e2ff`, `#a6c8ff`, `#78a9ff`, `#4589ff`, `#0f62fe`, `#0043ce`, `#002d9c` | [Carbon data-viz palettes](https://www.carbondesignsystem.com/building-blocks/data-visualization/color-palettes) |
| Categorical start | Purple 70, Cyan 50, Teal 70 | `#6929c4`, `#1192e8`, `#005d5d` | Carbon data-viz palettes |

Contrast notes:

- Ink `#161616` on white: **18.10:1**. Secondary `#525252`: **7.81:1**. Helper `#6f6f6f`: **5.02:1**.
- Blue 60 on white: **5.00:1**. White on Blue 60: **5.00:1**. Blue 60 on Gray 10: **4.55:1**.
- `$border-strong` `#8d8d8d` on white: **3.32:1**. Subtle `#e0e0e0`: **1.32:1**.
- Sequential vs white: Blue 20 **1.31:1**, Blue 30 **1.70:1**, Blue 40 **2.35:1**, Blue 50 **3.35:1**, Blue 60 **5.00:1**. Start a 3:1-safe ramp at Blue 50, or keep lighter steps only with labels and strokes.
- Ink on Blue 30: **10.62:1**. White on Blue 70: **7.79:1**.

#### Palette D — USWDS warm paper

Intended use: a less clinical civic look. Warm canvas, cool blue accent, gold used only as a small highlight. USWDS warns that color effects are cultural and personal; gold here is a canvas tint, not a status color ([USWDS using color](https://designsystem.digital.gov/design-tokens/color/overview/)).

| Role | Name | Hex |
|---|---|---|
| Canvas | `gold-5` | `#f5f0e6` |
| Surface | white | `#ffffff` |
| Command bar | `gold-10` | `#f1e5cd` |
| Ink | `gray-90` | `#1b1b1b` |
| Ink secondary | `gray-cool-70` / `base-darker` | `#3d4551` |
| Accent | `blue-warm-70v` | `#1a4480` |
| Accent vivid | `blue-warm-60v` | `#0050d8` |
| Sequential | `blue-warm-10` … `blue-warm-70v` | `#e1e7f1`, `#bbcae4`, `#98afd2`, `#7292c7`, `#4a77b4`, `#345d96`, `#2f4668` |
| Highlight | `gold-20v` | `#ffbe2e` |

Contrast notes:

- Ink on `gold-5`: **15.16:1**. `gray-cool-60` on `gold-5`: **5.94:1**.
- `gold-5` vs white: **1.14:1**. The warmth is atmospheric. Cards still need a real border or shadow to separate from the canvas.
- Use gold as a selected-chip wash or legend highlight, with ink text. Do not use gold as the only selected-state cue.

#### Palette E — Carbon dark command bar, light stage

Intended use: make the command surface the visual anchor. Carbon documents this as a high-contrast moment: “a dark UI Shell Header with a light theme page” ([Carbon color overview](https://www.carbondesignsystem.com/building-blocks/foundations/color/overview)).

| Role | Name | Hex |
|---|---|---|
| Command / header | Gray 100 | `#161616` |
| Command text | White | `#ffffff` |
| Command secondary text | Gray 30 | `#c6c6c6` |
| Stage canvas | Gray 10 | `#f4f4f4` |
| Stage surface | White | `#ffffff` |
| Stage ink | Gray 100 | `#161616` |
| Accent on dark | Blue 40 | `#78a9ff` |
| Accent on light | Blue 60 | `#0f62fe` |
| Focus on dark | White | `#ffffff` |

Contrast notes:

- White on Gray 100: **18.10:1**.
- Blue 40 `#78a9ff` on Gray 100 is a Carbon dark-theme link color (`$link-inverse`); confirm 4.5:1 in the prototype before using it for small text.
- Keep the stage light so maps and charts stay printable and familiar. Dark chrome plus light stage is enough to make the command bar feel finished.

### 4.5 Palette recommendation for BailLens

For later prototypes, start with **Palette A (USWDS civic blue)** or **Palette C (Carbon Gray 10)**.

- Both keep a light civic stage.
- Both publish sequential blues that can replace the current Tailwind-like heatmap ramp.
- Both give the command bar a real accent for the selected tab and focus ring.
- Palette E can be a second prototype if the thin-bar problem is partly a contrast problem: a dark command surface reads as a control even at 64 px.

Wire the chosen palette through `theme.css` tokens. The live UI currently bypasses those tokens. A palette swap that only changes Tailwind gray utilities will leave chart hex values and theme tokens out of sync.

Keep the BailLens black mark. Change the canvas, surfaces, ink, accent, borders, and data ramps.

---

## 5. Implications for later prototypes

Do not implement these in this research pass. They are the questions a later prototype should answer.

**Command bar**

1. Prototype a **substantial command surface** at 64–80 px, or two locked rows totaling 96–112 px, with the current Navigation compressed toward 48–56 px.
2. Restore visible filter labels and the most-common-crime metric.
3. Keep Map / Crimes / Judges / Records as stage-replacing tabs, implemented as a tab list.
4. Prefer overflow or a second locked row over `flex-wrap`.
5. Keep the page locked; let Judges and Records scroll inside the stage.
6. Compare one-row vs two-row command surfaces at desktop and at a narrow width. The research question is whether the bar feels like the primary control without eating the stage.

**Color**

1. Apply Palette A or C through theme tokens, including chart and heatmap hex values.
2. Replace `border-gray-300` control borders with a 3:1 border token.
3. Rebuild the heatmap ramp so the lightest meaningful step is distinguishable from the map well, with labels and a text table.
4. Give the selected tab and focus ring the accent color, and keep status colors separate from the sequential ramp.
5. Optionally prototype Palette E (dark command bar, light stage) against the light-bar versions.

**Out of scope for the next prototype unless asked**

- Dark-only dashboard.
- Recoloring judge-login or AI chat beyond shared tokens.
- Changing product features or data.

---

## 6. Gaps

Primary sources that could not be fully reached or that withheld the needed values:

- **Apple HIG HTML pages** (`https://developer.apple.com/design/human-interface-guidelines/toolbars` and `/color`) returned empty bodies to the fetch tool. The same articles were read from Apple’s official JSON (`https://developer.apple.com/tutorials/data/design/human-interface-guidelines/toolbars.json`) and Markdown (`https://developer.apple.com/design/human-interface-guidelines/color.md`, `.../accessibility.md`).
- **Material Design 3 baseline hex table.** `https://m3.material.io/styles/color/static/baseline` describes the baseline scheme and points to Figma / Theme Builder, and did not publish a hex table in the fetched HTML. Material Web token sources that should contain default palette values returned 404. This note therefore uses Material for roles, heights, and component behavior, and does **not** invent a Material baseline hex palette. The app-bar specs page did expose one baseline token color, `#6750A4`, for a search-view tint; that single value is not a full palette.
- **Material 3 small app bar height in dp.** The official specs page says to use default heights and shows measurement diagrams, but the small-bar numeric token did not appear in the fetched text. Medium baseline height **112 dp** did appear. Toolbar height **64 dp** appeared on the toolbar specs page.
- **USWDS chart-specific color tokens.** The data-visualizations page is guidance-only and does not publish a dedicated chart palette. Sequential recommendations above use published USWDS system / theme blues.
- **Carbon Gray 10 theme token table.** The fetched tokens page listed White-theme values. Gray 10 as a global background (`#f4f4f4`) is published on the Carbon color overview page.
- **Live computed styles.** This research did not open the running dashboard in a browser. Colors are taken from source classes, hardcoded hex, `theme.css`, and official token pages.

---

## 7. Source list

### Repository

- `frontend/src/app/App.tsx`
- `frontend/src/app/components/Navigation.tsx`
- `frontend/src/app/components/FilterBar.tsx`
- `frontend/src/app/components/MetricsBar.tsx`
- `frontend/src/app/components/BailHeatmap.tsx`
- `frontend/src/app/components/BailDistribution.tsx`
- `frontend/src/app/components/JudgesSection.tsx`
- `frontend/src/app/components/SolanaAuditFeed.tsx`
- `frontend/src/app/components/ChoroplethMap.tsx`
- `frontend/src/app/prototype/DashboardPrototype.tsx`
- `frontend/src/app/prototype/PrototypeSwitcher.tsx`
- `frontend/src/app/i18n.ts`
- `frontend/src/styles/theme.css`
- `frontend/package.json`

### Command bars, shells, density, accessibility patterns

- Fluent 2 Toolbar usage: https://fluent2.microsoft.design/components/web/react/core/toolbar/usage/
- Fluent 2 Layout: https://fluent2.microsoft.design/layout/
- Apple HIG Toolbars: https://developer.apple.com/design/human-interface-guidelines/toolbars
- Apple HIG Toolbars JSON: https://developer.apple.com/tutorials/data/design/human-interface-guidelines/toolbars.json
- Material 3 App bars overview: https://m3.material.io/components/app-bars/overview
- Material 3 App bars guidelines: https://m3.material.io/components/app-bars/guidelines
- Material 3 App bars specs: https://m3.material.io/components/app-bars/specs
- Material 3 Toolbars guidelines: https://m3.material.io/components/toolbars/guidelines
- Material 3 Toolbars specs: https://m3.material.io/components/toolbars/specs
- Material 3 Chips guidelines: https://m3.material.io/components/chips/guidelines
- Carbon UI shell header guidelines: https://www.carbondesignsystem.com/building-blocks/core/components/ui-shell-header/guidelines
- Carbon UI shell header specifications: https://www.carbondesignsystem.com/building-blocks/core/components/ui-shell-header/specifications
- Carbon data table guidelines: https://www.carbondesignsystem.com/building-blocks/core/components/data-table/guidelines
- Carbon data table specifications: https://www.carbondesignsystem.com/building-blocks/core/components/data-table/specifications
- GOV.UK header: https://design-system.service.gov.uk/components/header/
- GOV.UK generic header: https://design-system.service.gov.uk/components/generic-header/
- GOV.UK service navigation: https://design-system.service.gov.uk/components/service-navigation/
- GOV.UK layout: https://design-system.service.gov.uk/styles/layout/
- USWDS Header: https://designsystem.digital.gov/components/header/
- WAI-ARIA APG Toolbar: https://www.w3.org/WAI/ARIA/apg/patterns/toolbar/
- WAI-ARIA APG Tabs: https://www.w3.org/WAI/ARIA/apg/patterns/tabs/

### Color, contrast, data visualization

- WCAG 2.2: https://www.w3.org/TR/WCAG22/
- Understanding 1.4.1 Use of Color: https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html
- Understanding 1.4.3 Contrast (Minimum): https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html
- Understanding 1.4.10 Reflow: https://www.w3.org/WAI/WCAG22/Understanding/reflow.html
- Understanding 1.4.11 Non-text Contrast: https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast
- Understanding 2.4.11 Focus Not Obscured (Minimum): https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html
- Understanding 2.5.8 Target Size (Minimum): https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html
- USWDS Using color: https://designsystem.digital.gov/design-tokens/color/overview/
- USWDS Theme color tokens: https://designsystem.digital.gov/design-tokens/color/theme-tokens/
- USWDS System color tokens: https://designsystem.digital.gov/design-tokens/color/system-tokens/
- USWDS Data visualizations: https://designsystem.digital.gov/components/data-visualizations/
- USWDS Accessibility: https://designsystem.digital.gov/documentation/accessibility/
- GOV.UK Colour: https://design-system.service.gov.uk/styles/colour/
- Carbon Color overview: https://www.carbondesignsystem.com/building-blocks/foundations/color/overview
- Carbon Color tokens: https://www.carbondesignsystem.com/building-blocks/foundations/color/tokens
- Carbon Data visualization color palettes: https://www.carbondesignsystem.com/building-blocks/data-visualization/color-palettes
- Material 3 Color system overview: https://m3.material.io/styles/color/system/overview
- Material 3 Color roles: https://m3.material.io/styles/color/roles
- Material 3 Static baseline: https://m3.material.io/styles/color/static/baseline
- Material tokens mapping: https://github.com/material-foundation/material-tokens/blob/main/tokens.md
- Apple HIG Color: https://developer.apple.com/design/human-interface-guidelines/color
- Apple HIG Color Markdown: https://developer.apple.com/design/human-interface-guidelines/color.md
- Apple HIG Accessibility Markdown: https://developer.apple.com/design/human-interface-guidelines/accessibility.md
- Tailwind CSS Colors: https://tailwindcss.com/docs/colors
