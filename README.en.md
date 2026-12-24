# dsh-skills-manage

[中文](README.md) · **English**

Manage every Skill installed on this machine from **Settings → Skill Manager** in DeepSeek Harness (dsh), with an optional shortcut in the left sidebar. The plugin scans the default skill roots and the custom store directory, and DSH watches file changes so the session catalog refreshes automatically.

![Skills inventory](assets/screenshot-1.jpg)
![Import a skill directory](assets/screenshot-2.jpg)
![Create a skill](assets/screenshot-3.png)

## Features

- Lists the merged inventory of every installed skill, with its source directory, provider, real file path, and whether it is currently enabled.
- Creates, edits, enables, disables, and deletes skills.
- Imports a complete skill directory by dragging it onto the import window or choosing it through the directory picker, preserving resource files.
- Sets a custom store directory for new skills.
- Toggles a Skill Manager shortcut in the left sidebar.

### What the page shows

The page merges three sources into one list:

- **Disk scan**: follows the official filesystem provider's order over the project `.dsh/skills`, the project `.agents/skills`, the custom store directory, the user skill directory (`~/.dsh/skills`), the shared agents directory (`~/.agents/skills`), and the bundled directory when `DSH_BUNDLED_SKILL_DIR` is set.
- **Skill registry**: entries the scan cannot see (for example skills shipped inside a plugin, or skills registered at runtime) are filled in from the `ctx.skills` catalog.

Scanning the disk directly is intentional: the official filesystem provider is usually composed into an agent preset, so reading only the host registry would miss skills you installed yourself.

Each skill shows its name, description, source directory, actual file path, and whether it is enabled. The **Scanned directories** section lists the exact paths used for the last scan so you can verify them.

## Compatibility

| Item | Requirement |
| --- | --- |
| DeepSeek Harness | `>=0.2.2-rc.1 <0.3.0 \|\| ^0.3.0-rc.2 \|\| ^0.4.0-alpha.1` |
| Surface | Web and Desktop GUI |
| Node.js | `>=22` (provided by DSH; nothing extra to install) |

### What you can do

| Action | Behavior |
|---|---|
| Create a skill | Writes `<name>/SKILL.md` into the store directory with `name`, `description`, an optional `whenToUse`, and a body |
| Import a skill | Drag a skill directory in, or pick one with **Browse directory**; `SKILL.md` and its resource files are uploaded recursively, validated, then written to the store directory |
| Edit | Rewrites the description, when-to-use text, and body; the name cannot be changed |
| Enable / disable | Rewrites the two invocation fields in `SKILL.md` |
| Delete | Removes the whole skill directory (or a flat `<name>.md` file) |
| Details | Shows the frontmatter and the raw body |

### What enable and disable actually do

Disabling writes:

```yaml
disable-model-invocation: true
user-invocable: false
```

Enabling removes those two keys so the provider's default (allowed) applies again. This matches the official skill file specification: a disabled skill neither appears in later model catalogs nor can be loaded into later context through a model tool or a manual `/skill` call. Disabling does not retroactively remove a catalog or body already present in this session's history, but the next DSH catalog update replaces the old catalog explicitly so the skill stops being available.

### Directory import limits

An imported directory must have `SKILL.md` at its root declaring a valid `name` and `description`. Hidden files, `..` paths, and absolute paths are rejected. One import carries at most 200 files, no file above 2 MiB, and no more than 10 MiB in total; a failed write cleans up the directory it created.

### Read-only skills

Skills inside a packaged directory (a path containing `app.asar`) are shown but cannot be changed; the edit and delete buttons are disabled.

## Install

### From the DSH interface

1. Open the **Plugins** page in the sidebar.
2. Click **Add plugin**.
3. Paste one of these sources:
   - npm package: `@tachec/dsh-skills-manage` (recommended)
   - GitHub repository: `github:tachec/dsh-skills-manage`
   - local directory: the absolute path of this repository
4. Install and enable the bundle.

### With the CLI

```powershell
dsh plugin --profile web add @tachec/dsh-skills-manage
```

Installing from source also works: `dsh plugin --profile web add github:tachec/dsh-skills-manage`.

> The Desktop app manages its own `desktop` profile, so install it from **Plugins → Add plugin** there instead.

The page appears under **Settings → Skill Manager**; the sidebar shortcut is on by default and can be switched off on the page.

## Store directory

The default is the user skill directory `~/.dsh/skills`, which is also a directory the official provider already scans. After you set a custom absolute path:

- new and imported skills are written there;
- the plugin registers a borrowing provider with `ctx.skills` to supply that directory, so new skills reach the session catalog without a restart or a profile change;
- the page verifies the directory exists and is writable before saving.

When the store directory is empty the page falls back to the user skill directory and registers no extra provider, so one skill is never listed twice.

## Sidebar shortcut

The switch on the page controls whether a Skill Manager entry appears in the left sidebar. The choice is stored in `~/.dsh/dsh-skills-manage/preferences.json`, with a `localStorage` copy as the boot-time fallback so the entry does not flicker on refresh. Turning the shortcut off does not affect the **Settings → Skill Manager** entry.

## Security

- The API route is bound to the Host's signed browser-session authentication, and repeats a same-origin check for writes.
- Skill names must be kebab-case, which also prevents path traversal through the name.
- Deletion refuses a target that is itself a symlink, and refuses a filesystem root.
- Skills inside a packaged directory (`app.asar`) are shown read-only and cannot be edited or deleted here.

## Limitations

- Discovery is one level deep, matching the official provider: `<root>/<name>/SKILL.md` and `<root>/<name>.md`.
- Deleting is an irreversible filesystem operation; the UI confirms and shows the exact path first.
- The inventory is read on page load and on each explicit action; there is no background polling.

## Development

This plugin is a build-free DSH bundle: the Host half `index.js` and the browser half `client.js` load as source, with no bundling step.

```text
dsh-skills-manage/
├── index.js           # Host: authenticated route, scan, writes, preferences
├── client.js          # browser: settings page, main panel, dialogs, styles
├── cordis.patch.yml   # bundle row
├── package.json
├── locale/{en,zh}.json # plugin market display text
├── icon.svg
├── assets/            # README screenshots
├── test/
│   ├── host-smoke.mjs
│   └── client-render-smoke.mjs
├── README.md
├── README.en.md
├── CHANGELOG.md
└── LICENSE
```

```powershell
npm test        # host API + client render smoke tests
npm run check   # syntax check both halves
```

The host test runs against a scratch `DSH_HOME`, so it never touches a real profile.

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)
