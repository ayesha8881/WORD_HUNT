---
name: Word Hunt
description: A route-first 4×4 word game with light and dark themes.
colors:
  light-page: "#edf1e5"
  light-surface: "#f7f6ec"
  light-board-well: "#d7e3d4"
  light-ink: "#173c3a"
  light-muted: "#45635e"
  light-rule: "#bac9ba"
  light-primary: "#124744"
  light-accent: "#a63e39"
  light-route: "#a63e39"
  light-tile: "#f2b83d"
  light-tile-border: "#d5a12f"
  light-tile-ink: "#183d3a"
  light-success: "#246a5d"
  light-warning: "#80500f"
  light-error: "#9c3430"
  light-focus: "#155e58"
  light-button-text: "#ffffff"
  dark-page: "#141a1b"
  dark-surface: "#1d2527"
  dark-board-well: "#252e30"
  dark-ink: "#f0f0e9"
  dark-muted: "#b7c0bd"
  dark-rule: "#414b4d"
  dark-primary: "#ed625a"
  dark-route: "#dc5a53"
  dark-tile: "#f2f0e5"
  dark-tile-border: "#646d6d"
  dark-tile-ink: "#171d1e"
  dark-success: "#a8d7c9"
  dark-warning: "#f0ca7d"
  dark-error: "#ff9a91"
  dark-focus: "#ffd2ad"
  dark-button-text: "#181d1e"
typography:
  body:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.45
  title:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
    fontSize: "2rem"
    fontWeight: 850
    lineHeight: 1.1
    letterSpacing: "-0.04em"
  label:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
    fontSize: "0.73rem"
    fontWeight: 750
    letterSpacing: "0.065em"
rounded:
  control: "3px"
  tile: "0px"
components:
  primary-button-light:
    backgroundColor: "{colors.light-primary}"
    textColor: "{colors.light-button-text}"
    rounded: "{rounded.control}"
    padding: "8px 15px"
    height: "42px"
  primary-button-dark:
    backgroundColor: "{colors.dark-primary}"
    textColor: "{colors.dark-button-text}"
    rounded: "{rounded.control}"
    padding: "8px 15px"
    height: "42px"
  word-input-light:
    backgroundColor: "{colors.light-surface}"
    textColor: "{colors.light-ink}"
    rounded: "{rounded.control}"
    padding: "10px 12px"
    height: "48px"
  word-input-dark:
    backgroundColor: "{colors.dark-surface}"
    textColor: "{colors.dark-ink}"
    rounded: "{rounded.control}"
    padding: "10px 12px"
    height: "48px"
  button-secondary-light:
    backgroundColor: "transparent"
    textColor: "{colors.light-ink}"
    rounded: "{rounded.control}"
    padding: "8px 15px"
    height: "42px"
  button-secondary-dark:
    backgroundColor: "transparent"
    textColor: "{colors.dark-ink}"
    rounded: "{rounded.control}"
    padding: "8px 15px"
    height: "42px"
  letter-tile-light:
    backgroundColor: "{colors.light-tile}"
    textColor: "{colors.light-tile-ink}"
    rounded: "{rounded.tile}"
  letter-tile-dark:
    backgroundColor: "{colors.dark-tile}"
    textColor: "{colors.dark-tile-ink}"
    rounded: "{rounded.tile}"
  theme-option-light:
    backgroundColor: "transparent"
    textColor: "{colors.light-muted}"
    rounded: "{rounded.control}"
    padding: "5px 10px"
    height: "36px"
  theme-option-dark:
    backgroundColor: "transparent"
    textColor: "{colors.dark-muted}"
    rounded: "{rounded.control}"
    padding: "5px 10px"
    height: "36px"
---

# Design System: Word Hunt

## Overview

**Creative North Star: "The Word Route"**

The board is the main event: each found word becomes a legible route through sixteen letter stations. A single workhorse sans-serif voice, aligned round statistics, thin dividers, and restrained state colors keep attention on the timed task rather than on decoration.

Light mode pairs an airy sage field with amber tiles and deep teal ink. Dark mode moves the same structure onto charcoal, keeps the tiles warm and bright, and uses coral for the main action and route. The selected theme persists; before a player chooses, the interface follows the system appearance.

**Key Characteristics:**
- Keep the square letter grid as the visual anchor.
- Use one shared component geometry across both themes.
- Make the selected word's route clear without covering its letters.
- Prefer flat fields and full borders over card shadows or gradients.

## Colors

The two palettes preserve the same hierarchy while assigning the action and route accents to colors that stay distinct from the letter faces.

### Primary
- **Deep Teal / Signal Coral:** The primary action uses deep teal in light mode and coral in dark mode; the route accent is reserved for selected paths and related feedback.
- **Amber Letter Face:** The light-mode board uses amber tiles with dark teal lettering. Dark mode changes the tile face to warm ivory for contrast against the charcoal board well.

### Neutral
- **Sage Field and Warm Surface:** Light mode uses a pale sage page, warm ivory controls, and a cooler sage board well.
- **Charcoal Field and Ivory Tile:** Dark mode uses a near-black charcoal page and panels, with the same warm ivory letter tiles.
- **Tinted Ink and Rules:** Primary and secondary text, dividers, and borders are tinted to each mode rather than using neutral gray.

### Named Rules
**The Two-Mode Rule.** Light and dark themes share layout, tile geometry, and state vocabulary; only their color assignments change.

## Typography

**Display Font:** System sans-serif stack (same family as body)  
**Body Font:** System sans-serif stack  
**Label/Mono Font:** None; labels use the same sans-serif family.

**Character:** Compact, confident, and highly readable. Hierarchy comes from weight and size, not from a decorative display face.

### Hierarchy
- **Title** (850, 2rem, 1.1 line-height): Word Hunt identity at the top of the play surface.
- **Section heading** (780, 1.22rem): Word entry, found words, and results.
- **Body** (400, 1rem, 1.45 line-height): Instructions, feedback, and supporting copy.
- **Label** (750, 0.73–0.76rem, tracked uppercase): Round statistics and compact control labels.

**The One-Family Rule.** Keep interface text in the system sans-serif stack; distinguish roles through size, weight, and spacing.

## Layout

The play surface is a centered, wide single page. At desktop widths, a two-column work area pairs the larger 4×4 board with word entry and found words; round controls and the three aligned statistics sit above it. At 820px and below, the board and entry panel stack, with the board first. At 540px and below, controls, statistics, and tile spacing tighten while retaining comfortable tap targets. The board remains square at every width.

## Elevation & Depth

The interface is flat by default. Full borders, a tinted board well, and contrast between page, panel, and tile surfaces establish depth; tiles and panels do not rely on shadows.

**The Flat Surface Rule.** Do not add ambient shadows or glow to resting controls; use the palette and complete borders to separate regions.

## Shapes

Controls and inputs use lightly squared corners (3px). Letter tiles remain square with a complete border. Route stops are small circles; numbered badges use the same compact, squared vocabulary as the controls.

## Components

### Buttons
- **Primary:** 42px minimum height, compact padding, and the theme's primary action color.
- **Secondary:** Transparent surface with a full divider-colored border.
- **Selected difficulty:** Amber in light mode and warm ivory in dark mode, with dark lettering.
- **Hover / Focus / Disabled:** Hover deepens the action or border; keyboard focus uses a clear contrasting outline; disabled actions remain visibly subdued.

### Inputs / Fields
- **Word entry:** A 48px minimum-height field with a complete border, warm theme surface, and strong text.
- **Focus:** Change the border to the active primary color and retain the visible keyboard outline.
- **Disabled:** Use the raised surface tint and a disabled cursor.

### Letter Grid
- **Tiles:** A square 4×4 matrix with large centered letters. Light mode includes small teal station markers; dark mode keeps unselected faces clean.
- **Selected route:** A coral line joins selected tiles; numbered stops and the first-tile border identify path order without obscuring the letters.
- **Responsive behavior:** Preserve four equal columns and the square board on all viewports.

### Lists and Results
- **Found words:** Plain rows separated by full-width rules, with points aligned to the far edge.
- **Round review:** Found and missed words use distinct tinted surfaces and explicit text labels; selecting a result highlights its route on the board.

## Do's and Don'ts

### Do:
- **Do** keep the same board, layout, and selection grammar in both themes.
- **Do** use the coral route as a meaningful path indicator, not as decoration.
- **Do** retain visible focus, explicit status text, and text labels for found/missed states.
- **Do** follow system appearance until the player chooses a mode, then remember that choice.

### Don't:
- **Don't** add gradients, resting shadows, or decorative card shells.
- **Don't** make the board or route depend on color alone.
- **Don't** make the mobile board narrower than the available content width or change its 4×4 structure.
