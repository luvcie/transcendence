---
name: 42tris-frontend
description: Work on 42tris frontend screens and controls while preserving its Solid, Kobalte, UnoCSS, and game integration boundaries. Use for implementing or changing 42tris UI, not general frontend projects.
---

# 42tris frontend

Follow the user's task and applicable repository instructions, including any `AGENTS.md` Solid rules. Scale reading to the task: for a small Solid change, read the cheatsheet and primer below, the actual affected code and relevant installed declarations. Consult the full `docs/ARCHITECTURE.md`, configuration and wider upstream docs when the task needs them or something does not match. The implementation and current pins take precedence over the snapshot below; verify version-specific APIs. Do not impose a visual style or replace the chosen stack with Tailwind CSS or shadcn.

## Solid guidance

Before the first Solid edit, read `packages/web/node_modules/solid-js/CHEATSHEET.md`, especially “What changed from 1.x”, and `packages/web/node_modules/solid-js/skills/solid-2.0/SKILL.md`. Prefer these version-matched files to memory or this summary; the cheatsheet wins if they disagree. If missing, use [Solid for AI tools](https://docs.solidjs.com/guides/ai-tools) and relevant upstream docs, accounting for version differences. For coded warnings read `packages/web/node_modules/solid-js/skills/reactivity-diagnostics/SKILL.md`; for server components read `packages/web/node_modules/@solidjs/web/skills/server-components/SKILL.md`, when present.

Common Solid 2 mistakes (check the installed cheatsheet):

- Do not destructure reactive props; read `props` in tracked expressions. Pass values to components, e.g. `<Child count={count()} />`, not the accessor.
- `createEffect` takes compute and apply; a one-argument effect is invalid.
- Write signals and stores from event handlers, `onSettled` or actions, not memos, effect computations or component bodies. Use store draft setters, not path setters or `produce`.
- Read reactive values in JSX, a memo or an effect, not at the top of a component body.

Common Solid 1 replacements: `Suspense` to `Loading`, `onMount` to `onSettled`, `mergeProps`/`splitProps` to `merge`/`omit`, and `createResource` to an async memo under `<Loading>`. See the cheatsheet for the full list.

Treat coded development warnings such as `[REACTIVE_WRITE_IN_OWNED_SCOPE]` as defects: consult the repair guide, fix the cause and recheck rather than suppressing them. Name signals, memos and effects with `{ name }` for readable attribution.

## Project boundaries

- Solid owns its mounted UI containers; game views, editor and Minolens remain vanilla unless the task and current architecture say otherwise. Give each DOM element one owner.
- Game, Session, SoundPlayer and SkinState remain sources of truth. Subscribe through their existing events or callbacks; dispose subscriptions and mounted roots with their owners. Preserve Canvas rendering, skin loading and previews, game input, online session behavior and timing.
- Preserve fine-grained tracking and the installed Solid lifecycle and cleanup semantics. Existing `onSettled` subscriptions return cleanup functions.
- When touching a Kobalte component, read its installed declarations or source first. Use existing shared controls and its actual compound anatomy, labels, descriptions, presence attributes and keyboard/focus behavior. Give icon controls accessible names, keep inactive disclosure faces inert and manage focus transitions intentionally.
- When touching a slider, dialog or select, read the alpha observations in `docs/ARCHITECTURE.md`. Keep the existing native range, dialog and select fallbacks unless the task explicitly changes them; if so, reverify behavior.
- Use semantic `--ui-*` tokens and configured `u-` Wind4 utilities. Keep complete utility tokens statically present for extraction, including state variants such as `data-[checked]:u-justify-end`; use the project's class-array pattern to forward classes.
- Preserve the disabled global reset and existing control, focus, coarse-pointer and forced-colors styles. Avoid reset clashes with native or legacy UI.

## Verification and references

For reactive changes, use available diagnostics and lint when appropriate. `@solidjs/diagnostics` provides `captureArtifact`, `expectNoDiagnostics` and `expectRerunBudget`: capture, inspect, fix and recapture. Its `skills/agent-loops/SKILL.md` explains the loop when installed. The Solid Vite plugin's dev-only `/__solid/diagnostics` endpoint requires the app's diagnostics package and an enabled plugin option. `eslint-plugin-solid/configs/v2` supplies Solid 2 lint rules. Do not add dependencies or change configuration solely to enable these tools unless the task asks for it.

Run relevant existing tests and `bun run check`/build when applicable; inspect keyboard operation, focus return, accessibility semantics and state styling for changed controls, plus mobile/coarse-pointer layouts and performance where affected. Verify real behavior rather than assuming headless primitives guarantee it; report checks and limits honestly.

References: [Solid documentation index](https://docs.solidjs.com/llms.txt), [short primer](https://docs.solidjs.com/llms-small.txt), [onSettled](https://docs.solidjs.com/reference/solid-js/lifecycle-actions/on-settled/), and [Solid Vite plugin](https://github.com/solidjs/solid-vite-plugin). Append `.md` to a Solid docs page URL for Markdown. For Kobalte consult the [v2 introduction](https://kobalte.dev/docs/core/overview/introduction), [v2 changelog](https://kobalte.dev/docs/changelog/2-0-x), the installed declarations/source and the release matching the pin. See [UnoCSS Wind4](https://unocss.dev/presets/wind4), [extraction](https://unocss.dev/guide/extracting) and the [Vite guide](https://vite.dev/guide/). Current docs may describe newer versions.

**Snapshot at time of writing:** The inspected checkout pins Solid and `@solidjs/web` 2.0.4, Solid Vite plugin 3.0.1, Kobalte 2.0.0-alpha.5, UnoCSS 66.13.0 and Vite 8.4.0. The cheatsheet, primer, diagnostic repair guide and server-components skill are present; `@solidjs/diagnostics`, its agent-loops skill, and `eslint-plugin-solid` are absent. Plugin 3.0.1 supports the diagnostic endpoint, but it is not enabled or usable in the current configuration. No applicable `AGENTS.md` was found in the inspected project paths. Re-verify these findings in the current checkout.

When delegating or starting a fresh agent, provide this skill, the task and boundaries, relevant project paths, version-specific upstream links, and the cheatsheet and applicable package skill paths that actually exist in that checkout. Include the agent-loops path only if its diagnostics package and file are installed; otherwise provide the upstream docs fallback. Ask the agent to read them; do not assume it discovers the skill or infers the project's choices from library names.
