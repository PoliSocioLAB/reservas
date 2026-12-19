---
name: PoliSocioLAB Reservas
description: Architectural live-availability workspace for the three laboratories of the Facultad de Ciencias Políticas y Sociología (UGR).
colors:
  faculty-orange: "#B84408"
  faculty-orange-deep: "#963605"
  faculty-orange-ink: "#A63C06"
  faculty-orange-soft: "#FFF1E8"
  faculty-orange-line: "#E8B598"
  capacity-teal: "#0E6A52"
  capacity-teal-ink: "#0B5542"
  capacity-teal-wash: "#E7F4EF"
  capacity-teal-line: "#9FD4C3"
  mineral-ground: "#F4F5F7"
  mineral-rail: "#EAECEF"
  sheet-white: "#FFFFFF"
  sheet-tint: "#F9FAFB"
  slate-ink: "#171B20"
  slate-muted: "#4C525C"
  hairline-rule: "#D4D8E0"
  hairline-soft: "#E5E8EE"
  field-stroke: "#646A75"
  amber-ink: "#7A4106"
  amber-wash: "#FEF4E2"
  amber-line: "#E7C58B"
  crimson-ink: "#9B1C1C"
  crimson-wash: "#FDECEC"
  crimson-line: "#E8B4B4"
typography:
  headline:
    fontFamily: "Schibsted Grotesk, system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "2rem"
    fontWeight: 800
    lineHeight: 1.12
    letterSpacing: "-0.03em"
  title:
    fontFamily: "Schibsted Grotesk, system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 750
    lineHeight: 1.2
    letterSpacing: "-0.025em"
  subtitle:
    fontFamily: "Schibsted Grotesk, system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Schibsted Grotesk, system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0em"
  label:
    fontFamily: "Schibsted Grotesk, system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "0em"
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
    fontSize: "0.9rem"
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: "0em"
rounded:
  cell: "2px"
  sm: "6px"
  md: "8px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.faculty-orange}"
    textColor: "{colors.sheet-white}"
    rounded: "{rounded.sm}"
    padding: "8px 15px"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.faculty-orange-deep}"
    textColor: "{colors.sheet-white}"
  button-secondary:
    backgroundColor: "{colors.sheet-white}"
    textColor: "{colors.slate-ink}"
    rounded: "{rounded.sm}"
    padding: "8px 15px"
    height: "44px"
  button-danger:
    backgroundColor: "{colors.sheet-white}"
    textColor: "{colors.crimson-ink}"
    rounded: "{rounded.sm}"
    padding: "8px 15px"
    height: "44px"
  button-danger-solid:
    backgroundColor: "{colors.crimson-ink}"
    textColor: "{colors.sheet-white}"
    rounded: "{rounded.sm}"
    padding: "8px 15px"
    height: "44px"
  room-tab:
    backgroundColor: "{colors.sheet-tint}"
    textColor: "{colors.slate-ink}"
    rounded: "{rounded.md}"
    padding: "15px 16px"
  room-tab-active:
    backgroundColor: "{colors.sheet-white}"
    textColor: "{colors.slate-ink}"
    rounded: "{rounded.md}"
    padding: "15px 16px"
  day-button:
    backgroundColor: "{colors.sheet-white}"
    textColor: "{colors.slate-ink}"
    rounded: "{rounded.sm}"
    padding: "9px 4px"
    height: "48px"
  day-button-current:
    backgroundColor: "{colors.slate-ink}"
    textColor: "{colors.sheet-white}"
    rounded: "{rounded.sm}"
    padding: "9px 4px"
    height: "48px"
  status-tag-available:
    backgroundColor: "{colors.capacity-teal-wash}"
    textColor: "{colors.capacity-teal-ink}"
    rounded: "{rounded.pill}"
    padding: "4px 10px"
  status-tag-pending:
    backgroundColor: "{colors.amber-wash}"
    textColor: "{colors.amber-ink}"
    rounded: "{rounded.pill}"
    padding: "4px 10px"
  input-field:
    backgroundColor: "{colors.sheet-white}"
    textColor: "{colors.slate-ink}"
    rounded: "{rounded.sm}"
    padding: "9px 13px"
    height: "46px"
  sheet-card:
    backgroundColor: "{colors.sheet-white}"
    textColor: "{colors.slate-ink}"
    rounded: "{rounded.md}"
    padding: "20px"
---

# Design System: PoliSocioLAB Reservas

<!-- impeccable:design-map -->
Name: PoliSocioLAB Reservas
Colors: primary: faculty-orange #B84408; secondary: capacity-teal #0E6A52; tertiary: amber-ink #7A4106; neutral: mineral-ground #F4F5F7; primary: faculty-orange-deep #963605 (+19 more in the sidecar)
Fonts: Schibsted Grotesk (headline, title, subtitle, body, label); ui-monospace (mono)
Spacing: xs 4px, sm 8px, md 16px, lg 24px, xl 32px
Radius: cell 2px, sm 6px, md 8px, pill 999px
North Star: "Plano de Aulario"
Rules:
- The Faculty Header Rule. Faculty Orange anchors the sticky top bar and primary actions, never sprawling across body backgrounds or competing with availability green.
- The Single-Meaning Teal Rule. Capacity Teal appears exclusively for available room/seat capacity and confirmed valid/approved states—never as a decorative icon or secondary button fill.
- The Tabular Figures Rule. Every hour range (`08:00 – 09:00`), date numeral, seat fraction (`6/10 libres`), KPI counter, and character counter sets `font-variant-numeric: tabular-nums` so columns never jitter on state updates.
- The Fixed Step Rule. Heading sizes use fixed `rem` steps (`32px / 24px / 18px / 16px`, ≥1.25× jump per level) with `text-wrap: balance` on headings and `text-wrap: pretty` on paragraphs.
- The Flat-By-Default Rule. Every resting surface on the canvas is strictly shadow-free.
Elevation:
- Modal Overlay: 0 24px 48px -12px rgb(23 27 32 / 0.24)
- Active Tab Ring: inset 0 0 0 1px #B84408
Don't:
- Don't introduce warm cream/beige backgrounds, floating marketing hero banners, or drop shadows on resting containers.
- Don't nest bordered cards inside other bordered cards or attach decorative colored left-border accent bars to rounded elements.
- Don't use Capacity Teal (`#0E6A52`) for decorative accents or non-capacity buttons; reserve it strictly for open availability and verified valid/approved states.
- Don't load external font CDNs, third-party JS CDNs, or raw `:invalid` error styling that flags untouched form inputs before user interaction.
- Don't trigger destructive deletions or cancellations immediately on click or via browser `window.prompt`/`window.confirm` popups.
- Don't add filler subtitles, redundant helper captions, canned reason chips, or hardcoded `08:00–21:00` / `Hasta 10 plazas` blurbs; if copy doesn't convey a real constraint, location, or non-obvious behavior, omit it (see `AGENTS.md`).
Do:
- Do keep the sticky Faculty Orange header (`#B84408`) with the white-framed official Faculty emblem (`logo-facultad.jpg`) as the institutional anchor across all pages.
- (+5 more)
Full: .impeccable/design-full.md (read a section when you need its detail)
