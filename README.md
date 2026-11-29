# dsh-skills-manage

Manage every skill installed on this machine from **Settings → Skills**, with an optional shortcut in the DSH left sidebar.

![Skills inventory](assets/screenshot-1.jpg)
![Import a skill directory](assets/screenshot-2.jpg)
![Create a skill](assets/screenshot-3.png)

## What it does

- Lists the merged inventory of every installed skill, with its source directory, provider, real file path, and whether it is currently enabled.
- Creates, edits, enables, disables, and deletes skills.
- Imports a complete skill directory by dragging it onto the import window or choosing it through the directory picker, preserving resource files.
- Sets a custom store directory for new skills.
- Toggles a Skills shortcut in the left sidebar.

## Install

From npm:

```sh
dsh plugin --profile web add @tachec/dsh-skills-manage
```

Straight from the repository:

```sh
dsh plugin --profile web add github:tachec/dsh-skills-manage
```

The Desktop app manages its own `desktop` profile, so install it from **Plugins → Add plugin** there and paste either source. For development, choose this directory instead.

The page appears under **Settings → Skills**; the sidebar shortcut appears unless you switch it off.

## How enablement works

A skill is disabled by writing these two keys into its `SKILL.md` frontmatter:

```yaml
disable-model-invocation: true
user-invocable: false
```

Enabling removes both keys, so the provider's omitted-field default (allow) applies again. This is exactly the official skill-file grammar.

## Where skills are discovered

The page scans the same roots the stock filesystem provider uses, in this order:

| Source | Path |
|---|---|
| `project-dsh` | `<project>/.dsh/skills` |
| `project-agents` | `<project>/.agents/skills` |
| `custom` | the configured store directory (when it differs from the user root) |
| `user-dsh` | `$DSH_HOME/skills` (default `~/.dsh/skills`) |
| `user-agents` | `$DSH_AGENTS_HOME/skills` (default `~/.agents/skills`) |
| `bundled` | `$DSH_BUNDLED_SKILL_DIR`, when set |

Entries the scan cannot see — package-provided and runtime-registered skills — are merged in from the live `ctx.skills` catalog.

Scanning the roots directly is deliberate: the stock filesystem provider is normally mounted inside an agent preset, so a host-level registry read alone would miss the user's own skills.

## Store directory and the borrowed provider

The default store is the user skill root, which the stock provider already scans. When you point the store somewhere else, the plugin registers a borrowed provider on `ctx.skills` that serves that directory, so a newly created skill enters the catalog without a restart or a profile edit. The page proves the directory is writable before saving it.

## Security

- The API route is bound to the Host's signed browser-session authentication, and repeats a same-origin check for writes.
- Skill names must be kebab-case, which also prevents path traversal through the name.
- Deletion refuses a target that is itself a symlink, and refuses a filesystem root.
- Skills inside a packaged directory (`app.asar`) are shown read-only and cannot be edited or deleted here.

## Limitations

- Discovery is one level deep, matching the official provider: `<root>/<name>/SKILL.md` and `<root>/<name>.md`.
- Deleting is an irreversible filesystem operation; the UI confirms and shows the exact path first.
- The inventory is read on page load and on each explicit action; there is no background polling.

## Tests

```sh
npm test        # host API + client render smoke tests
npm run check   # syntax check both halves
```

The host test runs against a scratch `DSH_HOME`, so it never touches a real profile.
