# Changelog

## 1.2.0

- Published to npm as `@tachec/dsh-skills-manage`; the bundle row now uses the scoped package name.
- Renamed the navigation entry to Skills and the main page to Skills管理.
- Clarified automatic root scanning, catalog refresh, and the context-injection behavior of disabled Skills.

## 1.1.0

- Replaced pasted-Markdown import with directory drag-and-drop and a local directory picker.
- Import recursively uploads skill resources, validates all paths and sizes before writing, and cleans up a failed new directory.
- Fixed primary-button text contrast in dark mode using the same stable blue fill and inline `!important` protection as `dsh-mcp-manage`.
- Added pre-read upload limits, Windows path validation, exclusive file creation, keyboard focus styles, and accessible import feedback.

## 1.0.0

First release.

- Settings → Skills page listing every installed skill from the scanned roots plus the live `ctx.skills` catalog.
- Create, import, edit, enable, disable, and delete skills.
- Enablement rewrites `disable-model-invocation` and `user-invocable` in place.
- Configurable store directory, served by a borrowed `ctx.skills` provider.
- Optional left-sidebar shortcut, persisted to the Host and mirrored to `localStorage` for flicker-free boot.
- Localized in Chinese and English.
