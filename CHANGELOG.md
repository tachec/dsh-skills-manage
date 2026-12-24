# Changelog

## 1.4.1

- Changed: the plugin page title, Settings section, sidebar entry and main page
  heading are now **Skill管理器 / Skill Manager** (previously **Skills管理 /
  Skills manager** and **Skills**). The bundled locale metadata, READMEs,
  shortcut copy and patch comments follow the new name.

## 1.4.0

- Added: DeepSeek Harness 0.4.x support. `engines.dsh` now declares
  `>=0.2.2-rc.1 <0.3.0 || ^0.3.0-rc.2 || ^0.4.0-alpha.1`.
- Verified the Host route gate, the `ctx.skills` store provider and snapshot
  contract, and the Client slots and locale services against DSH 0.4.0-alpha.1;
  no Host or browser logic had to change for the upgrade.

## 1.3.1

- Fixed: Settings actions failed with `not-admitted` on DSH 0.3.0-rc.2. The
  Host admits the route and passes the admitted Peer to the handler as its
  trailing argument; the handler now reuses that Peer (requiring the owner
  principal) instead of admitting the same request a second time. Hosts
  without the Peer argument keep the `connection.admit()` and
  `authorizeIndex()` fallbacks.

## 1.3.0

- Added: DeepSeek Harness 0.3.x support. The API route now authenticates
  through `connection.admit()`, the request gate DSH 0.2.3 introduced, and
  keeps the older `connection.authorizeIndex()` path so one bundle still
  serves 0.2.x.
- Added: `engines.dsh` declares both supported lines:
  `>=0.2.2-rc.1 <0.3.0 || ^0.3.0-rc.2`.
- Fixed: every management request answered `503 host-auth-unavailable` on DSH
  0.2.3 and later, because `connection.authorizeIndex()` was removed. The gate
  now reports the Host's own rejection status (`401`, `403`, or `503`).

## 1.2.2

- Plugin documentation now uses the same two-README layout as
  `dsh-mcp-manage`: `README.md` is Chinese and `README.en.md` is English. The
  separate `docs/DETAIL.md` / `docs/DETAIL.zh.md` documents and their
  `meta.detail` declarations are gone, so the plugin page shows the README.
- `files` now ships `assets`, so the screenshots the README references exist in
  the published tarball instead of only in the repository.
- `exports` now publishes `./package.json`, so a resolver without Loader
  internals can locate the manifest with `resolve('<package>/package.json')`.
- Added `.gitignore` so `node_modules/`, logs, and the local preference file
  cannot be committed by accident, and `.gitattributes` to keep line endings
  stable across the repository, a fresh checkout, and the published tarball.

## 1.2.1

- Fixed: the client bundle now registers under the manifest package name
  `@tachec/dsh-skills-manage` instead of the unscoped `dsh-skills-manage`. The
  browser module system matches a factory to its boot-graph row by resolved
  package name, so 1.2.0 loaded but left the row unregistered and the page
  reported `loaded without registering "@tachec/dsh-skills-manage" via
  __ModuleLoader__.load`.
- The client render smoke test now compares the registration id with the package
  name from `package.json` instead of a hard-coded alias, so the same rename
  cannot pass CI again.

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
