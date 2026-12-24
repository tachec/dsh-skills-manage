/**
 * dsh-skills-manage — browser half.
 *
 * A Settings section (Settings → Skill Manager) that manages every skill installed on
 * this machine:
 *
 *   - the merged inventory (scanned roots plus the live catalog), with source,
 *     provider, path, and the resolved enablement each provider computed;
 *   - create a new directory-bundle skill in the store, import a pasted
 *     SKILL.md, edit a skill, enable/disable it, delete it;
 *   - a store-directory choice, and a sidebar shortcut toggle.
 *
 * The Host half owns persistence, validation, and every filesystem write; this
 * module only renders the snapshot and posts actions to
 * `/dsh-skills-manage/api`. Plain ModuleLoader bundle: no build step, React
 * from the page's module table.
 */

window.__ModuleLoader__.load({
  id: '@tachec/dsh-skills-manage',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    const name = 'dsh-skills-manage'
    const inject = ['slots', 'locale']
    const NS = 'settings.skillsManage'
    const ROUTE = '/dsh-skills-manage/api'
    const SHORTCUT_KEY = 'dsh-skills-manage.sidebarShortcut'
    const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
    const IMPORT_MAX_FILES = 200
    const IMPORT_MAX_FILE_BYTES = 2 * 1024 * 1024
    const IMPORT_MAX_TOTAL_BYTES = 10 * 1024 * 1024
    const IMPORT_MAX_DEPTH = 32
    const IMPORT_MAX_TRAVERSAL_MS = 15000

    /** The sidebar preference as this page last saw it; synchronous at boot. */
    function readLocalShortcut() {
      try {
        if (typeof localStorage === 'undefined') return true
        const stored = localStorage.getItem(SHORTCUT_KEY)
        if (stored === '0') return false
        if (stored === '1') return true
      } catch { /* storage denied: fall back to the default */ }
      return true
    }

    function writeLocalShortcut(enabled) {
      try {
        if (typeof localStorage === 'undefined') return
        localStorage.setItem(SHORTCUT_KEY, enabled === true ? '1' : '0')
      } catch { /* the Host preference remains authoritative */ }
    }

    // =========================================================================
    // Locale
    // =========================================================================

    const zh = {
      nav: 'Skill管理器',
      title: 'Skill管理器',
      lead: '集中管理本机已安装的 Skills：自动扫描默认技能目录和自定义存储目录，展示来源、路径与启停状态；支持新建、拖拽或浏览目录导入、编辑、启用、停用和删除。停用的 Skills 不会进入后续模型技能目录，也不能被加载到上下文中；文件变更由 DSH 自动监听并刷新目录。',
      refresh: '刷新',
      create: '新建技能',
      import: '导入技能',
      loading: '正在读取技能目录…',
      failed: '操作失败',
      retry: '重试',
      'summary.total': '共 {count} 个技能',
      'summary.enabled': '{count} 个已启用',
      'summary.disabled': '{count} 个已停用',
      'summary.warning': '{count} 条提示',
      'pref.shortcut': '在左侧栏显示 Skill管理器 快捷入口',
      'pref.shortcut.hint': '关闭后仍可从「设置 → Skill管理器」打开本页。',
      'pref.store': '自定义存储目录',
      'pref.store.hint': '新建和导入的技能默认保存在这里。留空则使用用户技能目录。',
      'pref.store.save': '保存目录',
      'pref.store.reset': '恢复默认',
      'pref.store.applied': '存储目录已更新',
      'search.placeholder': '按名称或描述筛选…',
      'search.empty': '没有匹配的技能',
      'empty.title': '还没有发现任何技能',
      'empty.hint': '新建一个技能，或把 SKILL.md 放到技能目录里。',
      'filter.all': '全部',
      'filter.enabled': '已启用',
      'filter.disabled': '已停用',
      'badge.disabled': '已停用',
      'badge.modelHidden': '模型不可见',
      'badge.managed': '本插件',
      'badge.readOnly': '只读',
      'source.project-dsh': '项目 .dsh',
      'source.project-agents': '项目 .agents',
      'source.custom': '自定义目录',
      'source.user-dsh': '用户目录',
      'source.user-agents': '共享 agents',
      'source.bundled': '内置',
      'source.runtime': '运行时',
      'source.other': '其他来源',
      'card.enable': '启用',
      'card.disable': '停用',
      'card.edit': '编辑',
      'card.delete': '删除',
      'card.detail': '详情',
      'card.path': '路径',
      'card.readOnly': '只读，无法在这里修改',
      'dialog.create.title': '新建技能',
      'dialog.create.sub': '在存储目录中创建一个新的技能目录',
      'dialog.import.title': '导入技能',
      'dialog.import.sub': '拖入技能目录，或浏览选择后上传',
      'import.drop.title': '将技能目录拖到此处',
      'import.drop.hint': '也可以点击“浏览目录”选择本地技能目录',
      'import.drop.browse': '浏览目录',
      'import.drop.or': '也可以拖入单个 SKILL.md 文件',
      'import.selected': '已选择目录：{name}',
      'import.files': '将上传 {count} 个文件',
      'import.noFiles': '目录中没有可导入的文件',
      'import.noSkill': '目录根目录必须包含 SKILL.md',
      'import.reading': '正在读取目录…',
      'import.readFailed': '无法读取所选目录，请重试',
      'import.limits': '最多 200 个文件，单文件不超过 2 MiB，合计不超过 10 MiB。',
      'import.moreFiles': '另有 {count} 个文件未展开',
      'import.dragOnlyDirectory': '请拖入一个技能目录，不要混合多个文件或目录',
      'import.nameHint': '导入后的技能名称取自 SKILL.md 的 name，保存到存储目录。',
      'dialog.edit.title': '编辑技能',
      'dialog.detail.title': '技能详情',
      'dialog.delete.title': '删除技能',
      'field.name': '技能名称',
      'field.name.hint': '小写字母、数字和连字符，例如 my-skill。创建后不可更改。',
      'field.description': '描述',
      'field.description.hint': '必填。告诉模型这个技能做什么，是它决定是否加载的主要依据。',
      'field.whenToUse': '适用时机（可选）',
      'field.whenToUse.hint': '补充什么时候应该使用这个技能。',
      'field.instructions': '操作说明',
      'field.instructions.hint': 'Markdown 正文。保存为 SKILL.md 的正文部分。',
      'field.markdown': 'SKILL.md 内容',
      'field.markdown.hint': '必须包含以 --- 包裹的 frontmatter，且含 name 和 description。',
      'field.directory': '存储目录',
      'placeholder.name': 'my-skill',
      'placeholder.description': '这个技能做什么，什么时候用…',
      'placeholder.whenToUse': '例如：当用户要求生成周报时',
      'placeholder.instructions': '## 步骤\n\n1. …',
      'placeholder.markdown': '---\nname: my-skill\ndescription: 这个技能做什么\n---\n\n# 我的技能\n\n…',
      'action.save': '保存',
      'action.cancel': '取消',
      'action.close': '关闭',
      'action.create': '创建',
      'action.import': '导入',
      'action.delete': '删除',
      'saving': '正在保存…',
      'created': '已创建技能 {name}',
      'imported': '已导入技能 {name}',
      'updated': '已保存技能 {name}',
      'enabled': '已启用技能 {name}',
      'disabled': '已停用技能 {name}',
      'removed': '已删除技能 {name}',
      'confirm.delete': '确定删除技能 {name} 吗？这会移除磁盘上的整个技能目录或文件，无法撤销。',
      'confirm.delete.path': '将删除：{path}',
      'error.name': '技能名称只能使用小写字母、数字和连字符。',
      'error.description': '请填写技能描述。',
      'warnings.title': '提示',
      'roots.title': '扫描的目录',
      'detail.frontmatter': 'Frontmatter',
      'detail.body': '正文',
      'detail.notEditable': '这个技能位于只读位置（例如打包目录），只能查看。',
      'copy': '复制路径',
      'copied': '路径已复制',
    }

    const en = {
      nav: 'Skill Manager',
      title: 'Skill Manager',
      lead: 'Manage installed Skills: automatically scan the default skill roots and custom store directory, then create, import directories by dragging or browsing, edit, enable, disable, and delete them. Disabled Skills are excluded from subsequent model catalogs and cannot be loaded into context. DSH watches the files and refreshes the catalog automatically.',
      refresh: 'Refresh',
      create: 'New skill',
      import: 'Import',
      loading: 'Reading skill directories…',
      failed: 'Action failed',
      retry: 'Retry',
      'summary.total': '{count} skills',
      'summary.enabled': '{count} enabled',
      'summary.disabled': '{count} disabled',
      'summary.warning': '{count} warnings',
      'pref.shortcut': 'Show a Skill Manager shortcut in the left sidebar',
      'pref.shortcut.hint': 'The page stays reachable from Settings → Skill Manager.',
      'pref.store': 'Custom store directory',
      'pref.store.hint': 'New and imported skills are saved here. Leave empty to use the user skill directory.',
      'pref.store.save': 'Save directory',
      'pref.store.reset': 'Use default',
      'pref.store.applied': 'Store directory updated',
      'search.placeholder': 'Filter by name or description…',
      'search.empty': 'No matching skills',
      'empty.title': 'No skills discovered yet',
      'empty.hint': 'Create a skill, or drop a SKILL.md into a skill directory.',
      'filter.all': 'All',
      'filter.enabled': 'Enabled',
      'filter.disabled': 'Disabled',
      'badge.disabled': 'Disabled',
      'badge.modelHidden': 'Model-hidden',
      'badge.managed': 'This plugin',
      'badge.readOnly': 'Read-only',
      'source.project-dsh': 'Project .dsh',
      'source.project-agents': 'Project .agents',
      'source.custom': 'Custom directory',
      'source.user-dsh': 'User directory',
      'source.user-agents': 'Shared agents',
      'source.bundled': 'Bundled',
      'source.runtime': 'Runtime',
      'source.other': 'Other source',
      'card.enable': 'Enable',
      'card.disable': 'Disable',
      'card.edit': 'Edit',
      'card.delete': 'Delete',
      'card.detail': 'Details',
      'card.path': 'Path',
      'card.readOnly': 'Read-only; cannot be changed here',
      'dialog.create.title': 'New skill',
      'dialog.create.sub': 'Create a new skill directory in the store',
      'dialog.import.title': 'Import skill',
      'dialog.import.sub': 'Drag in a skill directory, or browse and upload',
      'import.drop.title': 'Drag a skill directory here',
      'import.drop.hint': 'Or click Browse to choose a local skill directory',
      'import.drop.browse': 'Browse directory',
      'import.drop.or': 'You can also drop a single SKILL.md file',
      'import.selected': 'Selected directory: {name}',
      'import.files': '{count} files will be uploaded',
      'import.noFiles': 'No importable files in this directory',
      'import.noSkill': 'The directory root must contain SKILL.md',
      'import.reading': 'Reading directory…',
      'import.readFailed': 'Could not read the selected directory. Please try again.',
      'import.limits': 'Up to 200 files, 2 MiB each, and 10 MiB in total.',
      'import.moreFiles': '{count} more files not shown',
      'import.dragOnlyDirectory': 'Drop one skill directory, not mixed files or directories',
      'import.nameHint': 'The imported skill takes its name from SKILL.md and is saved in the store.',
      'dialog.edit.title': 'Edit skill',
      'dialog.detail.title': 'Skill details',
      'dialog.delete.title': 'Delete skill',
      'field.name': 'Skill name',
      'field.name.hint': 'Lowercase letters, digits, and hyphens, such as my-skill. Cannot be changed after creation.',
      'field.description': 'Description',
      'field.description.hint': 'Required. It tells the model what this skill does and is the main routing signal.',
      'field.whenToUse': 'When to use (optional)',
      'field.whenToUse.hint': 'Extra guidance on when this skill should be used.',
      'field.instructions': 'Instructions',
      'field.instructions.hint': 'Markdown body saved as the SKILL.md content.',
      'field.markdown': 'SKILL.md content',
      'field.markdown.hint': 'Must start with --- frontmatter containing name and description.',
      'field.directory': 'Store directory',
      'placeholder.name': 'my-skill',
      'placeholder.description': 'What this skill does, and when to use it…',
      'placeholder.whenToUse': 'For example: when the user asks for a weekly report',
      'placeholder.instructions': '## Steps\n\n1. …',
      'placeholder.markdown': '---\nname: my-skill\ndescription: What this skill does\n---\n\n# My skill\n\n…',
      'action.save': 'Save',
      'action.cancel': 'Cancel',
      'action.close': 'Close',
      'action.create': 'Create',
      'action.import': 'Import',
      'action.delete': 'Delete',
      'saving': 'Saving…',
      'created': 'Created skill {name}',
      'imported': 'Imported skill {name}',
      'updated': 'Saved skill {name}',
      'enabled': 'Enabled skill {name}',
      'disabled': 'Disabled skill {name}',
      'removed': 'Deleted skill {name}',
      'confirm.delete': 'Delete skill {name}? This removes the whole skill directory or file from disk and cannot be undone.',
      'confirm.delete.path': 'Will delete: {path}',
      'error.name': 'A skill name may only use lowercase letters, digits, and hyphens.',
      'error.description': 'Please fill in a description.',
      'warnings.title': 'Notices',
      'roots.title': 'Scanned directories',
      'detail.frontmatter': 'Frontmatter',
      'detail.body': 'Body',
      'detail.notEditable': 'This skill sits in a read-only location (such as a packaged directory) and can only be viewed.',
      'copy': 'Copy path',
      'copied': 'Path copied',
    }

    let translate = (key, params) => {
      const dict = zh
      const template = dict[key] ?? en[key] ?? key
      if (params === undefined) return template
      return template.replace(/\{(\w+)\}/g, (whole, token) => (params[token] === undefined ? whole : String(params[token])))
    }
    const t = (key, params) => translate(key, params)
    let localeVersion = 0
    const localeWatchers = new Set()

    function useLocaleVersion() {
      const [, setTick] = useState(0)
      useEffect(() => {
        const update = () => setTick((value) => value + 1)
        localeWatchers.add(update)
        return () => { localeWatchers.delete(update) }
      }, [])
      return localeVersion
    }

    // =========================================================================
    // Transport
    // =========================================================================

    async function request(payload) {
      const response = await fetch(ROUTE, {
        method: payload === undefined ? 'GET' : 'POST',
        credentials: 'same-origin',
        headers: payload === undefined ? {} : { 'content-type': 'application/json' },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const data = await response.json()
      if (data?.ok === false) {
        const error = new Error(data.error ?? 'error')
        error.code = data.code
        error.details = data.details
        throw error
      }
      return data
    }

    const loadState = () => request()

    function errorText(error) {
      if (error === undefined || error === null) return t('failed')
      if (typeof error === 'string') return error
      return error.message || t('failed')
    }

    // =========================================================================
    // Styles
    // =========================================================================

    const CSS = `
.skills-manage {
  --skills-manage-radius: 10px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  font-size: 14px;
  line-height: 1.55;
  color: var(--dsw-alias-label-primary, inherit);
  min-width: 0;
}
.skills-manage * { box-sizing: border-box; }
.skills-manage :is(button, input, textarea, select, summary, a):focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-static-blue-600, Highlight));
  outline-offset: 2px;
}
.skills-manage h3, .skills-manage h4 { margin: 0; font-weight: 600; }
.skills-manage p { margin: 0; }
.skills-manage code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; }

.skills-manage-lead { color: var(--dsw-alias-label-secondary, inherit); max-width: 72ch; }

.skills-manage-page {
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  box-sizing: border-box;
  padding: 20px 28px 40px;
}
.skills-manage-page-inner {
  display: flex;
  flex-direction: column;
  gap: 18px;
  width: min(100%, 1040px);
  margin: 0 auto;
}
.skills-manage-page-head { display: flex; align-items: center; gap: 10px; }
.skills-manage-page-glyph { display: inline-flex; color: var(--dsw-alias-brand-primary, #2563eb); }
.skills-manage-page-title { margin: 0; font-size: 22px; line-height: 1.25; font-weight: 600; color: var(--dsw-alias-label-primary, inherit); }

.skills-manage-pref {
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
  padding: 11px 14px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.28));
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1, transparent);
}
.skills-manage-pref-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.skills-manage-pref-label { font-size: 13.5px; font-weight: 500; }

.skills-manage-toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.skills-manage-chips { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
.skills-manage-chip {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 2px 9px; border-radius: 999px; font-size: 12px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.28));
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-secondary, inherit);
  white-space: nowrap;
}
.skills-manage-chip[data-tone="ok"] { color: var(--dsw-alias-state-success-primary, #2f9e44); }
.skills-manage-chip[data-tone="warn"] { color: var(--dsw-alias-state-warn-primary, #b7791f); }
.skills-manage-spacer { flex: 1 1 auto; }

.skills-manage-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-height: 30px; padding: 4px 11px;
  border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.38));
  background: transparent; color: inherit; font: inherit; font-size: 13px;
  cursor: pointer; white-space: nowrap;
  transition: background-color .12s ease, border-color .12s ease;
}
.skills-manage-btn:hover:not(:disabled) { background: color-mix(in srgb, currentColor 8%, transparent); }
.skills-manage-btn:active:not(:disabled) { background: color-mix(in srgb, currentColor 13%, transparent); }
.skills-manage-btn:disabled { opacity: .5; cursor: default; }
.skills-manage-btn[data-variant="primary"] {
  /* Use a stable saturated fill: brand-primary becomes near-white in the
     dark palette and would make the label invisible. */
  background: var(--dsw-static-blue-600, #2563eb) !important;
  border-color: transparent !important;
  color: var(--dsw-alias-label-on-color, #fff) !important;
}
.skills-manage-btn[data-variant="primary"]:hover:not(:disabled) { filter: brightness(.9); }
.skills-manage-btn[data-variant="primary"]:active:not(:disabled) { filter: brightness(.82); }
.skills-manage-btn[data-variant="danger"] { color: var(--dsw-alias-state-error-primary, #c9342c); border-color: color-mix(in srgb, currentColor 45%, transparent); }
.skills-manage-btn[data-size="sm"] { min-height: 26px; padding: 3px 9px; font-size: 12.5px; }
.skills-manage-icon-btn {
  display: inline-flex; align-items: center; justify-content: center;
  width: 28px; height: 28px; padding: 0;
  border-radius: 7px; border: 1px solid transparent;
  background: transparent; color: var(--dsw-alias-label-secondary, inherit);
  cursor: pointer;
}
.skills-manage-icon-btn:hover:not(:disabled) { background: color-mix(in srgb, currentColor 10%, transparent); color: var(--dsw-alias-label-primary, inherit); }
.skills-manage-icon-btn:disabled { opacity: .4; cursor: default; }
.skills-manage-icon-btn[data-tone="danger"]:hover:not(:disabled) { color: var(--dsw-alias-state-error-primary, #c9342c); }

.skills-manage-search {
  width: 100%; min-height: 32px; padding: 5px 9px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.45));
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1, Canvas);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit; font-size: 13px;
}
.skills-manage-filters { display: inline-flex; gap: 4px; padding: 3px; border-radius: 9px; background: color-mix(in srgb, currentColor 7%, transparent); align-self: flex-start; }
.skills-manage-filter {
  border: 1px solid transparent; border-radius: 7px; background: transparent;
  color: var(--dsw-alias-label-secondary, inherit); font: inherit; font-size: 12.5px;
  padding: 4px 12px; cursor: pointer;
}
.skills-manage-filter[data-active="true"] {
  background: var(--dsw-alias-bg-layer-1, Canvas);
  border-color: var(--dsw-alias-border-l2, rgba(128,128,128,.4));
  color: var(--dsw-alias-label-primary, inherit); font-weight: 600;
}

.skills-manage-list { display: flex; flex-direction: column; gap: 8px; }
.skills-manage-card {
  display: flex; align-items: flex-start; gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.28));
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1, transparent);
}
.skills-manage-card[data-disabled="true"] { opacity: .72; }
.skills-manage-card-body { display: flex; flex-direction: column; gap: 5px; min-width: 0; flex: 1 1 auto; }
.skills-manage-card-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.skills-manage-card-name { font-weight: 600; font-size: 13.5px; }
.skills-manage-card-desc { font-size: 12.5px; color: var(--dsw-alias-label-secondary, inherit); }
.skills-manage-card-path {
  font-size: 11.5px; color: var(--dsw-alias-label-secondary, inherit);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
}
.skills-manage-card-actions { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; flex-wrap: wrap; justify-content: flex-end; }
.skills-manage-badge {
  display: inline-flex; align-items: center;
  padding: 1px 7px; border-radius: 999px; font-size: 11px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.3));
  color: var(--dsw-alias-label-secondary, inherit);
  white-space: nowrap;
}
.skills-manage-badge[data-tone="ok"] { color: var(--dsw-alias-state-success-primary, #2f9e44); border-color: color-mix(in srgb, currentColor 40%, transparent); }
.skills-manage-badge[data-tone="idle"] { color: var(--dsw-alias-state-idle-primary, #888); }

.skills-manage-empty {
  display: flex; flex-direction: column; align-items: center; gap: 6px;
  padding: 34px 16px; text-align: center;
  border: 1px dashed var(--dsw-alias-border-l2, rgba(128,128,128,.4));
  border-radius: 12px; color: var(--dsw-alias-label-secondary, inherit); font-size: 13px;
}
.skills-manage-empty strong { color: var(--dsw-alias-label-primary, inherit); font-weight: 600; }
.skills-manage-warn {
  display: flex; flex-direction: column; gap: 3px;
  padding: 9px 12px; border-radius: 9px; font-size: 12.5px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary, #b7791f) 40%, transparent);
  color: var(--dsw-alias-state-warn-primary, #b7791f);
}
.skills-manage-roots { font-size: 12px; color: var(--dsw-alias-label-secondary, inherit); }
.skills-manage-roots summary { cursor: pointer; font-size: 12.5px; list-style: none; display: inline-flex; align-items: center; gap: 5px; }
.skills-manage-roots summary::-webkit-details-marker { display: none; }
.skills-manage-roots-body { display: flex; flex-direction: column; gap: 4px; margin-top: 8px; }
.skills-manage-root-row { display: flex; gap: 8px; align-items: baseline; }
.skills-manage-root-label { flex: 0 0 auto; min-width: 92px; }
.skills-manage-root-path { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 11.5px; word-break: break-all; }

.skills-manage-notice {
  font-size: 12.5px; color: var(--dsw-alias-state-success-primary, #2f9e44);
}
.skills-manage-error { font-size: 12.5px; color: var(--dsw-alias-state-error-primary, #c9342c); }

.skills-manage-switch {
  position: relative; flex: 0 0 auto;
  width: 38px; height: 22px; padding: 0;
  border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.45));
  background: color-mix(in srgb, currentColor 12%, transparent);
  cursor: pointer; transition: background-color .15s ease, border-color .15s ease;
}
.skills-manage-switch::after {
  content: ''; position: absolute; top: 2px; left: 2px;
  width: 16px; height: 16px; border-radius: 50%;
  background: var(--dsw-alias-bg-layer-1, #fff);
  box-shadow: 0 1px 3px rgba(0,0,0,.28);
  transition: transform .15s ease;
}
.skills-manage-switch[aria-checked="true"] {
  background: var(--dsw-alias-brand-primary, #2563eb);
  border-color: transparent;
}
.skills-manage-switch[aria-checked="true"]::after { transform: translateX(16px); }
.skills-manage-switch:disabled { opacity: .5; cursor: default; }

.skills-manage-dialog {
  width: min(680px, calc(100vw - 40px));
  max-height: min(86vh, 820px);
  padding: 0;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.45));
  border-radius: 14px;
  background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-2, Canvas));
  color: var(--dsw-alias-label-primary, inherit);
  box-shadow: 0 24px 64px rgba(0,0,0,.38);
  overflow: hidden;
}
.skills-manage-dialog[open] { display: flex; flex-direction: column; }
.skills-manage-dialog[data-size="sm"] { width: min(440px, calc(100vw - 40px)); }
.skills-manage-dialog::backdrop { background: rgba(0,0,0,.44); }
.skills-manage-dialog-head, .skills-manage-dialog-foot { flex: 0 0 auto; }
.skills-manage-dialog-body { flex: 1 1 auto; }
.skills-manage-dialog-head { display: flex; align-items: flex-start; gap: 10px; padding: 16px 18px 10px; }
.skills-manage-dialog-heading { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.skills-manage-dialog-title { font-size: 15px; font-weight: 600; }
.skills-manage-dialog-sub { font-size: 12px; color: var(--dsw-alias-label-secondary, inherit); }
.skills-manage-dialog-body { padding: 4px 18px 14px; overflow: auto; min-height: 0; display: flex; flex-direction: column; gap: 13px; }
.skills-manage-dialog-foot {
  display: flex; align-items: center; gap: 8px; justify-content: flex-end;
  padding: 11px 18px; border-top: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.25));
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #000) 3%, transparent);
}
.skills-manage-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.skills-manage-field-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.skills-manage-field-label { font-size: 12.5px; font-weight: 600; }
.skills-manage-field-hint { font-size: 11.5px; color: var(--dsw-alias-label-secondary, inherit); }
.skills-manage-dropzone {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 12px; min-height: 230px; padding: 28px 20px;
  border: 1px dashed var(--dsw-alias-border-l2, rgba(128,128,128,.5));
  border-radius: 12px; text-align: center;
  background: color-mix(in srgb, currentColor 2%, transparent);
  color: var(--dsw-alias-label-secondary, inherit);
  transition: border-color .15s ease, background-color .15s ease;
}
.skills-manage-dropzone[data-active="true"] {
  border-color: var(--dsw-static-blue-600, #2563eb);
  background: color-mix(in srgb, var(--dsw-static-blue-600, #2563eb) 10%, transparent);
}
.skills-manage-dropzone-title { font-size: 16px; font-weight: 600; color: var(--dsw-alias-label-primary, inherit); }
.skills-manage-dropzone-glyph { color: var(--dsw-alias-label-secondary, inherit); }
.skills-manage-dropzone-glyph svg { display: block; }
.skills-manage-selection { display: flex; flex-direction: column; gap: 5px; padding: 12px; border-radius: 10px; background: color-mix(in srgb, currentColor 5%, transparent); }
.skills-manage-selection-name { font-weight: 600; color: var(--dsw-alias-label-primary, inherit); }
.skills-manage-file-list { display: flex; flex-direction: column; gap: 3px; max-height: 140px; overflow: auto; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 11.5px; color: var(--dsw-alias-label-secondary, inherit); }
.skills-manage-file-list span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.skills-manage-input, .skills-manage-textarea {
  width: 100%; min-height: 32px; padding: 5px 9px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.45));
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1, Canvas);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit; font-size: 13px;
}
.skills-manage-textarea { min-height: 68px; resize: vertical; line-height: 1.55; }
.skills-manage-textarea[data-code="true"] { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; }
.skills-manage-input:disabled, .skills-manage-textarea:disabled { opacity: .6; }
.skills-manage-form-error { font-size: 12.5px; color: var(--dsw-alias-state-error-primary, #c9342c); }
.skills-manage-confirm-body { font-size: 13px; color: var(--dsw-alias-label-secondary, inherit); display: flex; flex-direction: column; gap: 6px; }
.skills-manage-confirm-path { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 11.5px; word-break: break-all; }
.skills-manage-detail-head { display: flex; flex-direction: column; gap: 4px; }
.skills-manage-detail-name { font-size: 16px; font-weight: 600; }
.skills-manage-detail-section { display: flex; flex-direction: column; gap: 4px; }
.skills-manage-detail-label { font-size: 11.5px; font-weight: 600; color: var(--dsw-alias-label-secondary, inherit); text-transform: uppercase; letter-spacing: .03em; }
.skills-manage-pre {
  margin: 0; padding: 10px 12px; border-radius: 9px;
  background: color-mix(in srgb, currentColor 5%, transparent);
  border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.25));
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px;
  white-space: pre-wrap; word-break: break-word; max-height: 320px; overflow: auto;
}
`

    function installStyles() {
      if (typeof document === 'undefined') return
      const existing = document.getElementById('dsh-skills-manage-styles')
      if (existing !== null) {
        existing.textContent = CSS
        return
      }
      const tag = document.createElement('style')
      tag.id = 'dsh-skills-manage-styles'
      tag.textContent = CSS
      document.head.appendChild(tag)
    }

    // =========================================================================
    // Primitives
    // =========================================================================

    const ICONS = {
      plus: 'M8 3.5v9M3.5 8h9',
      refresh: 'M13.2 8a5.2 5.2 0 1 1-1.6-3.8M13.3 2.6v3h-3',
      upload: 'M8 12.5V3.6M4.6 7 8 3.6 11.4 7M2.8 13.2h10.4',
      edit: 'M3 13l.7-2.9 6.8-6.8 2.2 2.2-6.8 6.8L3 13z',
      trash: 'M2.8 5h10.4M6 5V3.2h4V5M4.6 5l.8 8.2h4.7L11 5',
      chevron: 'M5.5 6.2 8 8.7l2.5-2.5',
      x: 'M4 4l8 8M12 4l-8 8',
      eye: 'M1.6 8S3.8 3.8 8 3.8 14.4 8 14.4 8 12.2 12.2 8 12.2 1.6 8 1.6 8zM8 6.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6z',
    }

    function Icon({ name: iconName, size }) {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: size ?? 14,
        height: size ?? 14,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      }, h('path', { d: ICONS[iconName] ?? '' }))
    }

    function Button({ children, onClick, variant, size, disabled, type }) {
      // Host-wide button rules can outrank a class selector. Pin the primary
      // action's fill and ink inline, exactly as the MCP manager does.
      const pinPrimary = (element) => {
        if (variant !== 'primary' || element === null) return
        element.style.setProperty('background', 'var(--dsw-static-blue-600, #2563eb)', 'important')
        element.style.setProperty('color', 'var(--dsw-alias-label-on-color, #fff)', 'important')
        element.style.setProperty('border-color', 'transparent', 'important')
      }
      return h('button', {
        type: type ?? 'button',
        className: 'skills-manage-btn',
        'data-variant': variant,
        'data-size': size,
        disabled: disabled === true,
        onClick,
        ref: variant === 'primary' ? pinPrimary : undefined,
      }, children)
    }

    function Switch({ checked, onChange, disabled, label }) {
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': checked === true ? 'true' : 'false',
        'aria-label': label,
        className: 'skills-manage-switch',
        disabled: disabled === true,
        onClick: () => { if (onChange !== undefined) onChange(!(checked === true)) },
      })
    }

    function Field({ label, hint, children }) {
      return h('div', { className: 'skills-manage-field' }, [
        h('div', { key: 'head', className: 'skills-manage-field-head' }, [
          h('span', { key: 'label', className: 'skills-manage-field-label' }, label),
          hint === undefined ? null : h('span', { key: 'hint', className: 'skills-manage-field-hint' }, hint),
        ]),
        h('div', { key: 'control' }, children),
      ])
    }

    /**
     * A native modal dialog: the top layer means the panel's scroll container
     * and stacking order cannot clip it.
     */
    function Dialog({ open, size, title, subtitle, onClose, footer, children }) {
      const ref = useRef(null)
      useEffect(() => {
        const node = ref.current
        if (node === null) return
        if (open === true && typeof node.showModal === 'function') {
          if (!node.open) node.showModal()
        } else if (open !== true && node.open) {
          node.close()
        }
      }, [open])
      useEffect(() => {
        const node = ref.current
        if (node === null) return
        const onCancel = (event) => {
          event.preventDefault()
          if (onClose !== undefined) onClose()
        }
        node.addEventListener('cancel', onCancel)
        return () => node.removeEventListener('cancel', onCancel)
      }, [onClose])
      return h('dialog', {
        ref,
        className: 'skills-manage-dialog',
        'data-size': size,
        onClick: (event) => { if (event.target === ref.current && onClose !== undefined) onClose() },
      }, [
        h('div', { key: 'head', className: 'skills-manage-dialog-head' }, [
          h('div', { key: 'heading', className: 'skills-manage-dialog-heading' }, [
            h('div', { key: 'title', className: 'skills-manage-dialog-title' }, title),
            subtitle === undefined ? null : h('div', { key: 'sub', className: 'skills-manage-dialog-sub' }, subtitle),
          ]),
          h('div', { key: 'spacer', className: 'skills-manage-spacer' }),
          h('button', {
            key: 'close',
            type: 'button',
            className: 'skills-manage-icon-btn',
            'aria-label': t('action.close'),
            onClick: onClose,
          }, h(Icon, { name: 'x' })),
        ]),
        h('div', { key: 'body', className: 'skills-manage-dialog-body' }, children),
        footer === undefined || footer === null
          ? null
          : h('div', { key: 'foot', className: 'skills-manage-dialog-foot' }, footer),
      ])
    }

    // =========================================================================
    // Skill card
    // =========================================================================

    const SOURCE_KEYS = {
      'project-dsh': 'source.project-dsh',
      'project-agents': 'source.project-agents',
      custom: 'source.custom',
      'user-dsh': 'source.user-dsh',
      'user-agents': 'source.user-agents',
      bundled: 'source.bundled',
      runtime: 'source.runtime',
    }

    function sourceLabel(source) {
      const key = SOURCE_KEYS[source]
      return key === undefined ? t('source.other') : t(key)
    }

    function SkillCard({ skill, busy, onToggle, onEdit, onDelete, onDetail }) {
      const enabled = skill.enabled === true
      return h('div', { className: 'skills-manage-card', 'data-disabled': enabled ? 'false' : 'true' }, [
        h('div', { key: 'body', className: 'skills-manage-card-body' }, [
          h('div', { key: 'head', className: 'skills-manage-card-head' }, [
            h('span', { key: 'name', className: 'skills-manage-card-name' }, skill.name),
            h('span', {
              key: 'state',
              className: 'skills-manage-badge',
              'data-tone': enabled ? 'ok' : 'idle',
            }, enabled ? '●' : '○'),
            h('span', { key: 'source', className: 'skills-manage-badge' }, sourceLabel(skill.source)),
            enabled ? null : h('span', { key: 'off', className: 'skills-manage-badge', 'data-tone': 'idle' }, t('badge.disabled')),
            skill.modelInvocable === false && skill.userInvocable === true
              ? h('span', { key: 'hidden', className: 'skills-manage-badge' }, t('badge.modelHidden'))
              : null,
            skill.managed === true ? h('span', { key: 'managed', className: 'skills-manage-badge' }, t('badge.managed')) : null,
            skill.editable !== true
              ? h('span', { key: 'readonly', className: 'skills-manage-badge', 'data-tone': 'idle' }, t('badge.readOnly'))
              : null,
          ]),
          skill.description === '' ? null : h('div', { key: 'desc', className: 'skills-manage-card-desc' }, skill.description),
          skill.path === '' ? null : h('div', { key: 'path', className: 'skills-manage-card-path', title: skill.path }, skill.path),
        ]),
        h('div', { key: 'actions', className: 'skills-manage-card-actions' }, [
          h(Button, {
            key: 'toggle',
            size: 'sm',
            disabled: busy || skill.editable !== true,
            onClick: () => onToggle(skill, !enabled),
          }, enabled ? t('card.disable') : t('card.enable')),
          h('button', {
            key: 'detail',
            type: 'button',
            className: 'skills-manage-icon-btn',
            'aria-label': t('card.detail'),
            title: t('card.detail'),
            onClick: () => onDetail(skill),
          }, h(Icon, { name: 'eye' })),
          h('button', {
            key: 'edit',
            type: 'button',
            className: 'skills-manage-icon-btn',
            'aria-label': t('card.edit'),
            title: skill.editable === true ? t('card.edit') : t('card.readOnly'),
            disabled: busy || skill.editable !== true,
            onClick: () => onEdit(skill),
          }, h(Icon, { name: 'edit' })),
          h('button', {
            key: 'delete',
            type: 'button',
            className: 'skills-manage-icon-btn',
            'data-tone': 'danger',
            'aria-label': t('card.delete'),
            title: skill.editable === true ? t('card.delete') : t('card.readOnly'),
            disabled: busy || skill.editable !== true,
            onClick: () => onDelete(skill),
          }, h(Icon, { name: 'trash' })),
        ]),
      ])
    }

    // =========================================================================
    // Dialogs: create / import / edit / detail / delete
    // =========================================================================

    function CreateDialog({ open, state, busy, error, onClose, onSubmit }) {
      const [form, setForm] = useState({ name: '', description: '', whenToUse: '', instructions: '' })
      const [localError, setLocalError] = useState('')
      useEffect(() => {
        if (open === true) {
          setForm({ name: '', description: '', whenToUse: '', instructions: '' })
          setLocalError('')
        }
      }, [open])
      const submit = () => {
        if (!SKILL_NAME.test(form.name.trim())) { setLocalError(t('error.name')); return }
        if (form.description.trim() === '') { setLocalError(t('error.description')); return }
        setLocalError('')
        onSubmit({
          name: form.name.trim(),
          description: form.description.trim(),
          whenToUse: form.whenToUse,
          instructions: form.instructions,
        })
      }
      const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }))
      return h(Dialog, {
        open,
        title: t('dialog.create.title'),
        subtitle: t('dialog.create.sub'),
        onClose: busy ? undefined : onClose,
        footer: [
          h(Button, { key: 'cancel', onClick: onClose, disabled: busy }, t('action.cancel')),
          h(Button, { key: 'create', variant: 'primary', onClick: submit, disabled: busy }, busy ? t('saving') : t('action.create')),
        ],
      }, [
        h(Field, { key: 'name', label: t('field.name'), hint: t('field.name.hint') },
          h('input', {
            className: 'skills-manage-input',
            value: form.name,
            placeholder: t('placeholder.name'),
            disabled: busy,
            onChange: update('name'),
          })),
        h(Field, { key: 'desc', label: t('field.description'), hint: t('field.description.hint') },
          h('textarea', {
            className: 'skills-manage-textarea',
            value: form.description,
            placeholder: t('placeholder.description'),
            disabled: busy,
            onChange: update('description'),
          })),
        h(Field, { key: 'when', label: t('field.whenToUse'), hint: t('field.whenToUse.hint') },
          h('input', {
            className: 'skills-manage-input',
            value: form.whenToUse,
            placeholder: t('placeholder.whenToUse'),
            disabled: busy,
            onChange: update('whenToUse'),
          })),
        h(Field, { key: 'body', label: t('field.instructions'), hint: t('field.instructions.hint') },
          h('textarea', {
            className: 'skills-manage-textarea',
            'data-code': 'true',
            value: form.instructions,
            placeholder: t('placeholder.instructions'),
            disabled: busy,
            style: { minHeight: '150px' },
            onChange: update('instructions'),
          })),
        state === null || state.storeDir === undefined
          ? null
          : h('div', { key: 'store', className: 'skills-manage-field-hint' }, `${t('field.directory')}: ${state.storeDir}`),
        localError === '' ? null : h('div', { key: 'local', className: 'skills-manage-form-error' }, localError),
        error === '' || error === undefined ? null : h('div', { key: 'error', className: 'skills-manage-form-error' }, error),
      ])
    }

    function ImportDialog({ open, busy, error, onClose, onSubmit }) {
      const [files, setFiles] = useState([])
      const [directoryName, setDirectoryName] = useState('')
      const [localError, setLocalError] = useState('')
      const [dragging, setDragging] = useState(false)
      const [reading, setReading] = useState(false)
      const inputRef = useRef(null)
      const readVersion = useRef(0)
      const blocked = busy || reading

      useEffect(() => {
        readVersion.current += 1
        if (open === true) {
          setFiles([])
          setDirectoryName('')
          setLocalError('')
          setDragging(false)
          setReading(false)
        }
      }, [open])

      const normalizePath = (value) => String(value || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
      const relativePath = (file, root) => {
        if (file.relativePath !== undefined) return normalizePath(file.relativePath)
        const full = normalizePath(file.webkitRelativePath || file.name)
        const marker = root === '' ? '' : `${root}/`
        return marker !== '' && full.startsWith(marker) ? full.slice(marker.length) : full
      }

      const encodeFile = (file) => new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onerror = () => reject(new Error(t('import.readFailed')))
        reader.onload = () => {
          const result = String(reader.result || '')
          const comma = result.indexOf(',')
          resolve(comma < 0 ? result : result.slice(comma + 1))
        }
        reader.readAsDataURL(file)
      })

      const readFiles = async (selected, root) => {
        const version = ++readVersion.current
        const list = Array.from(selected || []).filter((file) => file && (typeof file.arrayBuffer === 'function' || typeof FileReader !== 'undefined'))
        setReading(true)
        setLocalError('')
        setFiles([])
        setDirectoryName(root || '')
        try {
          if (list.length > IMPORT_MAX_FILES) throw new Error(t('import.limits'))
          const totalBytes = list.reduce((sum, file) => sum + (file.size || 0), 0)
          if (totalBytes > IMPORT_MAX_TOTAL_BYTES || list.some(file => (file.size || 0) > IMPORT_MAX_FILE_BYTES)) {
            throw new Error(t('import.limits'))
          }
          const entries = []
          for (const file of list) {
            if (readVersion.current !== version) return
            if (file.size > IMPORT_MAX_FILE_BYTES) throw new Error(t('import.limits'))
            const path = relativePath(file, root)
            if (path === '' || path.split('/').some((part) => part.startsWith('.'))) continue
            if (path.split('/').some((part) => part === '' || part === '.' || part === '..')) {
              throw new Error(`${t('import.readFailed')}: ${path}`)
            }
            const encoding = await encodeFile(file)
            if (readVersion.current !== version) return
            entries.push({ path, encoding, size: file.size, name: file.name, relativePath: path })
          }
          const hasSkill = entries.some((entry) => entry.path === 'SKILL.md')
          setFiles(entries)
          if (entries.length === 0) setLocalError(t('import.noFiles'))
          else if (!hasSkill) setLocalError(t('import.noSkill'))
        } catch (failure) {
          if (readVersion.current === version) setLocalError(errorText(failure))
        } finally {
          if (readVersion.current === version) setReading(false)
        }
      }

      const chooseDirectory = (event) => {
        const input = event.target
        const selected = Array.from(input.files || [])
        const first = selected[0]
        const root = first === undefined ? '' : normalizePath(first.webkitRelativePath || '').split('/')[0]
        readFiles(selected, root)
        input.value = ''
      }

      const drop = (event) => {
        event.preventDefault()
        const version = ++readVersion.current
        setDragging(false)
        if (blocked) return
        const items = Array.from(event.dataTransfer?.items || [])
        const entries = items.map((item) => typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null)
        const directory = entries.length === 1 && entries[0] !== null && entries[0].isDirectory === true ? entries[0] : null
        if (directory !== null) {
          const collected = []
          const traversalStartedAt = Date.now()
          const walk = (entry, prefix, depth = 0) => new Promise((resolve, reject) => {
            if (readVersion.current !== version) { resolve(); return }
            if (depth > IMPORT_MAX_DEPTH || Date.now() - traversalStartedAt > IMPORT_MAX_TRAVERSAL_MS || collected.length >= IMPORT_MAX_FILES) {
              reject(new Error(t('import.limits')))
              return
            }
            if (entry.isFile) {
              entry.file((file) => {
                if (readVersion.current !== version) { resolve(); return }
                if (file.size > IMPORT_MAX_FILE_BYTES) { reject(new Error(t('import.limits'))); return }
                Object.defineProperty(file, 'relativePath', { value: prefix + file.name, configurable: true })
                collected.push(file)
                resolve()
              }, reject)
              return
            }
            const reader = entry.createReader()
            const children = []
            const readBatch = () => reader.readEntries((batch) => {
              if (batch.length === 0) {
                Promise.all(children.map((child) => walk(child, `${prefix}${entry.name}/`, depth + 1))).then(resolve, reject)
                return
              }
              children.push(...batch)
              readBatch()
            }, reject)
            readBatch()
          })
          setReading(true)
          setDirectoryName(directory.name)
          setFiles([])
          setLocalError('')
          walk(directory, '').then(() => {
            if (readVersion.current !== version) return
            setReading(false)
            readFiles(collected, directory.name)
          }).catch((failure) => {
            if (readVersion.current !== version) return
            setReading(false)
            setLocalError(errorText(failure))
          })
          return
        }
        const dropped = Array.from(event.dataTransfer?.files || [])
        if (dropped.length === 1 && dropped[0].name === 'SKILL.md') {
          readFiles(dropped, '')
          return
        }
        setLocalError(t('import.dragOnlyDirectory'))
      }

      const submit = () => {
        if (blocked) return
        if (files.length === 0) { setLocalError(t('import.noFiles')); return }
        if (!files.some((file) => file.path === 'SKILL.md')) { setLocalError(t('import.noSkill')); return }
        setLocalError('')
        const totalBytes = files.reduce((sum, file) => sum + (file.size || 0), 0)
        if (files.length > IMPORT_MAX_FILES || totalBytes > IMPORT_MAX_TOTAL_BYTES || files.some(file => (file.size || 0) > IMPORT_MAX_FILE_BYTES)) {
          setLocalError(t('import.limits'))
          return
        }
        onSubmit({ files: files.map((file) => ({ path: file.path, encoding: file.encoding, relativePath: file.relativePath })) })
      }

      const dropzone = h('div', {
        key: 'dropzone',
        className: 'skills-manage-dropzone',
        'data-active': dragging ? 'true' : 'false',
        onDragEnter: (event) => { event.preventDefault(); if (!blocked) setDragging(true) },
        onDragOver: (event) => {
          event.preventDefault()
          if (event.dataTransfer) event.dataTransfer.dropEffect = blocked ? 'none' : 'copy'
        },
        onDragLeave: (event) => {
          if (event.relatedTarget === null || !event.currentTarget.contains(event.relatedTarget)) setDragging(false)
        },
        onDrop: drop,
      }, [
        h('div', { key: 'glyph', className: 'skills-manage-dropzone-glyph' }, h(Icon, { name: 'upload', size: 38 })),
        h('div', { key: 'title', className: 'skills-manage-dropzone-title' }, t('import.drop.title')),
        h('div', { key: 'hint', className: 'skills-manage-field-hint' }, t('import.drop.hint')),
        h(Button, { key: 'browse', onClick: () => inputRef.current?.click(), disabled: blocked }, t('import.drop.browse')),
        h('div', { key: 'or', className: 'skills-manage-field-hint' }, t('import.drop.or')),
        h('input', {
          key: 'input',
          ref: inputRef,
          type: 'file',
          webkitdirectory: 'true',
          directory: 'true',
          multiple: true,
          style: { display: 'none' },
          disabled: blocked,
          onChange: chooseDirectory,
        }),
      ])

      const selection = files.length === 0 ? null : h('div', { key: 'selection', className: 'skills-manage-selection' }, [
        h('div', { key: 'name', className: 'skills-manage-selection-name' }, t('import.selected', { name: directoryName || 'SKILL.md' })),
        h('div', { key: 'count', className: 'skills-manage-field-hint' }, t('import.files', { count: files.length })),
        h('div', { key: 'list', className: 'skills-manage-file-list' }, files.slice(0, 40).map((file) => h('span', { key: file.path, title: file.path }, file.path))),
        files.length > 40 ? h('div', { key: 'more', className: 'skills-manage-field-hint' }, t('import.moreFiles', { count: files.length - 40 })) : null,
      ])

      return h(Dialog, {
        open,
        title: t('dialog.import.title'),
        subtitle: t('dialog.import.sub'),
        onClose: blocked ? undefined : onClose,
        footer: [
          h(Button, { key: 'cancel', onClick: onClose, disabled: blocked }, t('action.cancel')),
          h(Button, { key: 'import', variant: 'primary', onClick: submit, disabled: blocked || files.length === 0 || localError !== '' }, busy ? t('saving') : t('action.import')),
        ],
      }, [
        dropzone,
        reading ? h('div', { key: 'reading', className: 'skills-manage-field-hint', role: 'status', 'aria-live': 'polite' }, t('import.reading')) : null,
        selection,
        h('div', { key: 'name-hint', className: 'skills-manage-field-hint' }, `${t('import.nameHint')} ${t('import.limits')}`),
        localError === '' ? null : h('div', { key: 'local', className: 'skills-manage-form-error', role: 'alert' }, localError),
        error === '' || error === undefined ? null : h('div', { key: 'error', className: 'skills-manage-form-error', role: 'alert' }, error),
      ])
    }

    function EditDialog({ open, skill, busy, error, onClose, onSubmit }) {
      const [form, setForm] = useState({ description: '', whenToUse: '', instructions: '' })
      const [loading, setLoading] = useState(false)
      const [loadError, setLoadError] = useState('')
      useEffect(() => {
        if (open !== true || skill === null || skill === undefined) return
        setLoading(true)
        setLoadError('')
        setForm({ description: skill.description ?? '', whenToUse: skill.whenToUse ?? '', instructions: '' })
        request({ action: 'read', name: skill.name })
          .then((data) => {
            setForm({
              description: data.skill?.description ?? '',
              whenToUse: data.skill?.whenToUse ?? '',
              instructions: data.skill?.content ?? '',
            })
          })
          .catch((failure) => setLoadError(errorText(failure)))
          .finally(() => setLoading(false))
      }, [open, skill])
      const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }))
      const submit = () => {
        onSubmit({
          name: skill.name,
          description: form.description.trim(),
          whenToUse: form.whenToUse,
          instructions: form.instructions,
        })
      }
      const blocked = busy || loading
      return h(Dialog, {
        open,
        title: t('dialog.edit.title'),
        subtitle: skill === null || skill === undefined ? undefined : skill.name,
        onClose: blocked ? undefined : onClose,
        footer: [
          h(Button, { key: 'cancel', onClick: onClose, disabled: blocked }, t('action.cancel')),
          h(Button, { key: 'save', variant: 'primary', onClick: submit, disabled: blocked }, blocked ? t('saving') : t('action.save')),
        ],
      }, [
        loading ? h('div', { key: 'loading', className: 'skills-manage-field-hint' }, t('loading')) : null,
        h(Field, { key: 'name', label: t('field.name') },
          h('input', { className: 'skills-manage-input', value: skill?.name ?? '', disabled: true })),
        h(Field, { key: 'desc', label: t('field.description'), hint: t('field.description.hint') },
          h('textarea', {
            className: 'skills-manage-textarea',
            value: form.description,
            disabled: blocked,
            onChange: update('description'),
          })),
        h(Field, { key: 'when', label: t('field.whenToUse'), hint: t('field.whenToUse.hint') },
          h('input', {
            className: 'skills-manage-input',
            value: form.whenToUse,
            disabled: blocked,
            onChange: update('whenToUse'),
          })),
        h(Field, { key: 'body', label: t('field.instructions'), hint: t('field.instructions.hint') },
          h('textarea', {
            className: 'skills-manage-textarea',
            'data-code': 'true',
            value: form.instructions,
            disabled: blocked,
            style: { minHeight: '220px' },
            onChange: update('instructions'),
          })),
        loadError === '' ? null : h('div', { key: 'load', className: 'skills-manage-form-error' }, loadError),
        error === '' || error === undefined ? null : h('div', { key: 'error', className: 'skills-manage-form-error' }, error),
      ])
    }

    function DetailDialog({ open, detail, busy, error, onClose }) {
      const loading = detail === null
      return h(Dialog, {
        open,
        size: 'sm',
        title: t('dialog.detail.title'),
        subtitle: detail?.skill?.name,
        onClose,
        footer: [h(Button, { key: 'close', variant: 'primary', onClick: onClose }, t('action.close'))],
      }, loading
        ? [error === '' || error === undefined
            ? h('div', { key: 'loading', className: 'skills-manage-field-hint' }, t('loading'))
            : h('div', { key: 'error', className: 'skills-manage-form-error' }, error)]
        : [
            h('div', { key: 'head', className: 'skills-manage-detail-head' }, [
              h('div', { key: 'name', className: 'skills-manage-detail-name' }, detail.skill.name),
              h('div', { key: 'desc', className: 'skills-manage-field-hint' }, detail.skill.description),
              h('div', { key: 'meta', className: 'skills-manage-field-hint' }, [
                sourceLabel(detail.skill.source),
                detail.skill.provider === '' ? '' : ` · ${detail.skill.provider}`,
              ].join('')),
            ]),
            detail.skill.path === ''
              ? null
              : h(Field, { key: 'path', label: t('card.path') },
                  h('div', { className: 'skills-manage-confirm-path' }, detail.skill.path)),
            detail.skill.frontmatter === null || detail.skill.frontmatter === undefined
              ? null
              : h('div', { key: 'fm', className: 'skills-manage-detail-section' }, [
                  h('div', { key: 'label', className: 'skills-manage-detail-label' }, t('detail.frontmatter')),
                  h('pre', { key: 'pre', className: 'skills-manage-pre' }, detail.skill.frontmatter),
                ]),
            h('div', { key: 'body', className: 'skills-manage-detail-section' }, [
              h('div', { key: 'label', className: 'skills-manage-detail-label' }, t('detail.body')),
              h('pre', { key: 'pre', className: 'skills-manage-pre' }, detail.skill.content || '—'),
            ]),
            detail.skill.editable === true
              ? null
              : h('div', { key: 'ro', className: 'skills-manage-field-hint' }, t('detail.notEditable')),
          ])
    }

    function ConfirmDialog({ open, skill, busy, error, onClose, onConfirm }) {
      return h(Dialog, {
        open,
        size: 'sm',
        title: t('dialog.delete.title'),
        onClose: busy ? undefined : onClose,
        footer: [
          h(Button, { key: 'cancel', onClick: onClose, disabled: busy }, t('action.cancel')),
          h(Button, { key: 'delete', variant: 'danger', onClick: onConfirm, disabled: busy }, busy ? t('saving') : t('action.delete')),
        ],
      }, [
        h('div', { key: 'body', className: 'skills-manage-confirm-body' }, [
          h('div', { key: 'text' }, skill === null ? '' : t('confirm.delete', { name: skill.name })),
          skill === null || skill.path === ''
            ? null
            : h('div', { key: 'path' }, [
                h('div', { key: 'label' }, t('confirm.delete.path', { path: '' })),
                h('div', { key: 'value', className: 'skills-manage-confirm-path' }, skill.path),
              ]),
        ]),
        error === '' || error === undefined ? null : h('div', { key: 'error', className: 'skills-manage-form-error' }, error),
      ])
    }

    // =========================================================================
    // Root
    // =========================================================================

    let applySidebarShortcut = () => {}

    function SettingsRoot() {
      useLocaleVersion()
      const [state, setState] = useState(null)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState(false)
      const [query, setQuery] = useState('')
      const [filter, setFilter] = useState('all')
      const [storeDraft, setStoreDraft] = useState(null)
      const [dialog, setDialog] = useState(null)
      const [dialogError, setDialogError] = useState('')
      const [detail, setDetail] = useState(null)
      const live = useRef(true)
      const noticeTimer = useRef(null)

      const flash = useCallback((message) => {
        setNotice(message)
        clearTimeout(noticeTimer.current)
        noticeTimer.current = setTimeout(() => { if (live.current) setNotice('') }, 2400)
      }, [])

      const applyState = useCallback((next) => {
        if (next === undefined || next === null) return
        setState(next)
        setStoreDraft((current) => (current === null ? next.storeDir : current))
      }, [])

      const load = useCallback((options) => {
        if (options?.silent !== true) setError('')
        loadState().then((next) => {
          if (!live.current) return
          applyState(next)
        }).catch((failure) => {
          if (!live.current || options?.silent === true) return
          setError(errorText(failure))
        })
      }, [applyState])

      useEffect(() => {
        live.current = true
        load()
        return () => {
          live.current = false
          clearTimeout(noticeTimer.current)
        }
      }, [load])

      /** Run one write, then adopt the snapshot the Host returned. */
      const run = useCallback(async (payload) => {
        setBusy(true)
        setDialogError('')
        try {
          const result = await request(payload)
          applyState(result.state)
          if (result.sidebarShortcut !== undefined) writeLocalShortcut(result.sidebarShortcut)
          return result
        } catch (failure) {
          setDialogError(errorText(failure))
          throw failure
        } finally {
          if (live.current) setBusy(false)
        }
      }, [applyState])

      const closeDialog = useCallback(() => {
        setDialog(null)
        setDialogError('')
        setDetail(null)
      }, [])

      const onCreate = useCallback((form) => {
        run({ action: 'create', ...form }).then((result) => {
          closeDialog()
          flash(t('created', { name: result.created?.name ?? form.name }))
        }).catch(() => {})
      }, [run, closeDialog, flash])

      const onImport = useCallback((form) => {
        run({ action: 'import', ...form }).then((result) => {
          closeDialog()
          flash(t('imported', { name: result.created?.name ?? '' }))
        }).catch(() => {})
      }, [run, closeDialog, flash])

      const onUpdate = useCallback((form) => {
        run({ action: 'update', ...form }).then(() => {
          closeDialog()
          flash(t('updated', { name: form.name }))
        }).catch(() => {})
      }, [run, closeDialog, flash])

      const onToggle = useCallback((skill, enabled) => {
        run({ action: 'toggle', name: skill.name, enabled }).then(() => {
          flash(t(enabled ? 'enabled' : 'disabled', { name: skill.name }))
        }).catch((failure) => { flash(errorText(failure)) })
      }, [run, flash])

      const onDelete = useCallback(() => {
        const skill = dialog?.skill
        if (skill === undefined || skill === null) return
        run({ action: 'remove', name: skill.name }).then(() => {
          closeDialog()
          flash(t('removed', { name: skill.name }))
        }).catch(() => {})
      }, [run, closeDialog, flash, dialog])

      const onDetail = useCallback((skill) => {
        setDetail(null)
        setDialogError('')
        setDialog({ kind: 'detail', skill })
        request({ action: 'read', name: skill.name })
          .then((data) => { if (live.current) setDetail(data) })
          .catch((failure) => { if (live.current) setDialogError(errorText(failure)) })
      }, [])

      const onShortcut = useCallback((enabled) => {
        writeLocalShortcut(enabled)
        applySidebarShortcut(enabled)
        run({ action: 'preferences', sidebarShortcut: enabled })
          .then((result) => {
            const authoritative = result.state?.preferences?.sidebarShortcut === true
            writeLocalShortcut(authoritative)
            applySidebarShortcut(authoritative)
          })
          .catch(() => {})
      }, [run])

      const onSaveStore = useCallback((value) => {
        run({ action: 'store-dir', storeDir: value }).then((result) => {
          setStoreDraft(result.storeDir ?? '')
          flash(t('pref.store.applied'))
        }).catch((failure) => { setError(errorText(failure)) })
      }, [run, flash])

      const skills = Array.isArray(state?.skills) ? state.skills : []
      const enabledCount = skills.filter((skill) => skill.enabled === true).length
      const disabledCount = skills.length - enabledCount
      const warnings = Array.isArray(state?.warnings) ? state.warnings : []
      const normalized = query.trim().toLowerCase()
      const visible = skills.filter((skill) => {
        if (filter === 'enabled' && skill.enabled !== true) return false
        if (filter === 'disabled' && skill.enabled === true) return false
        if (normalized === '') return true
        return skill.name.toLowerCase().includes(normalized)
          || String(skill.description ?? '').toLowerCase().includes(normalized)
      })

      return h('div', { className: 'skills-manage' }, [
        h('p', { key: 'lead', className: 'skills-manage-lead' }, t('lead')),

        // Sidebar preference
        h('div', { key: 'shortcut', className: 'skills-manage-pref' }, [
          h('div', { key: 'text', className: 'skills-manage-pref-text' }, [
            h('span', { key: 'label', className: 'skills-manage-pref-label' }, t('pref.shortcut')),
            h('span', { key: 'hint', className: 'skills-manage-field-hint' }, t('pref.shortcut.hint')),
          ]),
          h(Switch, {
            key: 'switch',
            checked: state?.preferences?.sidebarShortcut === true,
            disabled: state === null,
            label: t('pref.shortcut'),
            onChange: onShortcut,
          }),
        ]),

        // Store directory
        h('div', { key: 'store', className: 'skills-manage-pref' }, [
          h('div', { key: 'text', className: 'skills-manage-pref-text' }, [
            h('span', { key: 'label', className: 'skills-manage-pref-label' }, t('pref.store')),
            h('span', { key: 'hint', className: 'skills-manage-field-hint' }, t('pref.store.hint')),
            h('span', { key: 'path', className: 'skills-manage-card-path' }, state?.storeDir ?? ''),
          ]),
          h('div', { key: 'controls', className: 'skills-manage-card-actions' }, [
            h('input', {
              key: 'input',
              className: 'skills-manage-input',
              style: { width: '260px' },
              value: storeDraft ?? '',
              placeholder: state?.defaultStoreDir ?? '',
              disabled: state === null || busy,
              onChange: (event) => setStoreDraft(event.target.value),
            }),
            h(Button, {
              key: 'save',
              size: 'sm',
              disabled: state === null || busy,
              onClick: () => onSaveStore(storeDraft ?? ''),
            }, t('pref.store.save')),
            h(Button, {
              key: 'reset',
              size: 'sm',
              disabled: state === null || busy,
              onClick: () => onSaveStore(''),
            }, t('pref.store.reset')),
          ]),
        ]),

        // Toolbar
        h('div', { key: 'toolbar', className: 'skills-manage-toolbar' }, [
          h('div', { key: 'chips', className: 'skills-manage-chips' }, [
            h('span', { key: 'total', className: 'skills-manage-chip' }, t('summary.total', { count: skills.length })),
            h('span', { key: 'on', className: 'skills-manage-chip', 'data-tone': 'ok' }, t('summary.enabled', { count: enabledCount })),
            disabledCount === 0
              ? null
              : h('span', { key: 'off', className: 'skills-manage-chip' }, t('summary.disabled', { count: disabledCount })),
            warnings.length === 0
              ? null
              : h('span', { key: 'warn', className: 'skills-manage-chip', 'data-tone': 'warn' }, t('summary.warning', { count: warnings.length })),
          ]),
          h('div', { key: 'spacer', className: 'skills-manage-spacer' }),
          h(Button, {
            key: 'refresh',
            size: 'sm',
            disabled: busy,
            onClick: () => load(),
          }, [h(Icon, { key: 'icon', name: 'refresh' }), t('refresh')]),
          h(Button, {
            key: 'import',
            size: 'sm',
            disabled: busy,
            onClick: () => { setDialogError(''); setDialog({ kind: 'import' }) },
          }, [h(Icon, { key: 'icon', name: 'upload' }), t('import')]),
          h(Button, {
            key: 'create',
            size: 'sm',
            variant: 'primary',
            disabled: busy,
            onClick: () => { setDialogError(''); setDialog({ kind: 'create' }) },
          }, [h(Icon, { key: 'icon', name: 'plus' }), t('create')]),
        ]),

        // Search and filters
        h('div', { key: 'search', className: 'skills-manage-toolbar' }, [
          h('input', {
            key: 'input',
            className: 'skills-manage-search',
            style: { flex: '1 1 220px' },
            value: query,
            placeholder: t('search.placeholder'),
            onChange: (event) => setQuery(event.target.value),
          }),
          h('div', { key: 'filters', className: 'skills-manage-filters' }, [
            h('button', {
              key: 'all', type: 'button', className: 'skills-manage-filter',
              'data-active': filter === 'all' ? 'true' : 'false',
              onClick: () => setFilter('all'),
            }, t('filter.all')),
            h('button', {
              key: 'enabled', type: 'button', className: 'skills-manage-filter',
              'data-active': filter === 'enabled' ? 'true' : 'false',
              onClick: () => setFilter('enabled'),
            }, t('filter.enabled')),
            h('button', {
              key: 'disabled', type: 'button', className: 'skills-manage-filter',
              'data-active': filter === 'disabled' ? 'true' : 'false',
              onClick: () => setFilter('disabled'),
            }, t('filter.disabled')),
          ]),
        ]),

        notice === '' ? null : h('div', { key: 'notice', className: 'skills-manage-notice' }, notice),
        error === '' ? null : h('div', { key: 'error', className: 'skills-manage-error' }, error),

        warnings.length === 0
          ? null
          : h('div', { key: 'warnings', className: 'skills-manage-warn' },
              [h('strong', { key: 'title' }, t('warnings.title'))].concat(
                warnings.map((message, index) => h('span', { key: `w${index}` }, message)),
              )),

        state === null
          ? h('div', { key: 'loading', className: 'skills-manage-empty' }, t('loading'))
          : null,

        state !== null && skills.length === 0
          ? h('div', { key: 'empty', className: 'skills-manage-empty' }, [
              h('strong', { key: 'title' }, t('empty.title')),
              h('span', { key: 'hint' }, t('empty.hint')),
            ])
          : null,

        state !== null && skills.length > 0 && visible.length === 0
          ? h('div', { key: 'nomatch', className: 'skills-manage-empty' }, t('search.empty'))
          : null,

        visible.length === 0
          ? null
          : h('div', { key: 'list', className: 'skills-manage-list' },
              visible.map((skill) => h(SkillCard, {
                key: skill.name,
                skill,
                busy,
                onToggle,
                onEdit: (target) => { setDialogError(''); setDialog({ kind: 'edit', skill: target }) },
                onDelete: (target) => { setDialogError(''); setDialog({ kind: 'delete', skill: target }) },
                onDetail,
              }))),

        state === null || !Array.isArray(state.roots) || state.roots.length === 0
          ? null
          : h('details', { key: 'roots', className: 'skills-manage-roots' }, [
              h('summary', { key: 'summary' }, [
                h(Icon, { key: 'icon', name: 'chevron', size: 12 }),
                t('roots.title'),
              ]),
              h('div', { key: 'body', className: 'skills-manage-roots-body' },
                state.roots.map((root) => h('div', { key: root.path, className: 'skills-manage-root-row' }, [
                  h('span', { key: 'label', className: 'skills-manage-root-label' }, root.label),
                  h('span', { key: 'path', className: 'skills-manage-root-path' }, root.path),
                ]))),
            ]),

        // Dialogs
        h(CreateDialog, {
          key: 'create-dialog',
          open: dialog?.kind === 'create',
          state,
          busy,
          error: dialogError,
          onClose: closeDialog,
          onSubmit: onCreate,
        }),
        h(ImportDialog, {
          key: 'import-dialog',
          open: dialog?.kind === 'import',
          busy,
          error: dialogError,
          onClose: closeDialog,
          onSubmit: onImport,
        }),
        h(EditDialog, {
          key: 'edit-dialog',
          open: dialog?.kind === 'edit',
          skill: dialog?.kind === 'edit' ? dialog.skill : null,
          busy,
          error: dialogError,
          onClose: closeDialog,
          onSubmit: onUpdate,
        }),
        h(DetailDialog, {
          key: 'detail-dialog',
          open: dialog?.kind === 'detail',
          detail,
          busy,
          error: dialogError,
          onClose: closeDialog,
        }),
        h(ConfirmDialog, {
          key: 'delete-dialog',
          open: dialog?.kind === 'delete',
          skill: dialog?.kind === 'delete' ? dialog.skill : null,
          busy,
          error: dialogError,
          onClose: closeDialog,
          onConfirm: onDelete,
        }),
      ])
    }

    // =========================================================================
    // Main panel and sidebar entry
    // =========================================================================

    /** A compact bookshelf of skills, drawn in currentColor. */
    function LibraryGlyph({ size }) {
      const edge = size ?? 18
      return h('svg', {
        width: edge,
        height: edge,
        viewBox: '0 0 36 36',
        fill: 'none',
        'aria-hidden': 'true',
      }, [
        h('rect', { key: 'shelf', x: 6, y: 27.4, width: 24, height: 2.6, rx: 1.3, fill: 'currentColor' }),
        h('rect', { key: 'b1', x: 8.6, y: 8.4, width: 4.6, height: 19, rx: 1.4, fill: 'currentColor', opacity: 0.9 }),
        h('rect', { key: 'b2', x: 14.4, y: 11.6, width: 4.6, height: 15.8, rx: 1.4, fill: 'currentColor', opacity: 0.65 }),
        h('path', {
          key: 'b3',
          d: 'M20.9 12.4l4.4 1.2c.7.2 1.1.9 1 1.6l-3.4 12.4',
          stroke: 'currentColor',
          strokeWidth: 2.2,
          strokeLinecap: 'round',
          opacity: 0.4,
        }),
      ])
    }

    /** The skill manager as a global main panel, opened from the sidebar entry. */
    function HubPage() {
      useLocaleVersion()
      return h('div', { className: 'skills-manage-page' },
        h('div', { className: 'skills-manage-page-inner' }, [
          h('header', { key: 'head', className: 'skills-manage-page-head' }, [
            h('span', { key: 'glyph', className: 'skills-manage-page-glyph' }, h(LibraryGlyph, { size: 22 })),
            h('h1', { key: 'title', className: 'skills-manage-page-title' }, t('title')),
          ]),
          h(SettingsRoot, { key: 'root' }),
        ]))
    }

    function HubGlyph({ size }) {
      return h(LibraryGlyph, { size: size ?? 18 })
    }

    // =========================================================================
    // Plugin entry
    // =========================================================================

    function apply(ctx) {
      installStyles()
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-skills-manage: dictionary')
      translate = ctx.locale.bind(NS)
      const bump = () => {
        localeVersion += 1
        translate = ctx.locale.bind(NS)
        for (const update of localeWatchers) update()
      }
      if (typeof ctx.locale.subscribe === 'function') {
        ctx.effect(() => {
          const off = ctx.locale.subscribe(bump)
          return () => { if (typeof off === 'function') off() }
        }, 'dsh-skills-manage: locale changes')
      }

      // One settings page, always composed.
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'skills-manage',
        order: 32,
        label: () => translate('nav'),
        locale: NS,
      }, SettingsRoot))

      // The global panel is always composed; the sidebar entry that opens it
      // is the preference the user controls from the page.
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'skills-manage' }, HubPage))

      let launcherDispose = null
      let launcherOn = false
      const setLauncher = (on) => {
        const next = on === true
        if (next === launcherOn) return
        launcherOn = next
        if (next) {
          launcherDispose = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
            name: 'sidebar.panellist',
            id: 'skills-manage',
            order: 27,
            label: () => translate('nav'),
            locale: NS,
          }, HubGlyph))
        } else if (launcherDispose !== null) {
          launcherDispose()
          launcherDispose = null
        }
      }
      applySidebarShortcut = setLauncher
      let shortcutAlive = true
      ctx.effect(() => () => {
        shortcutAlive = false
        applySidebarShortcut = () => {}
        if (launcherDispose !== null) {
          launcherDispose()
          launcherDispose = null
        }
        launcherOn = false
      }, 'dsh-skills-manage: sidebar shortcut lifetime')

      // Register synchronously from the last browser-local choice, then
      // reconcile with the Host preference; the Host can still be starting.
      setLauncher(readLocalShortcut())
      const syncShortcut = (attempt) => {
        if (!shortcutAlive) return
        loadState().then((snapshot) => {
          if (!shortcutAlive) return
          const on = snapshot.preferences?.sidebarShortcut === true
          writeLocalShortcut(on)
          setLauncher(on)
        }).catch(() => {
          if (shortcutAlive && attempt < 6 && typeof window !== 'undefined') {
            setTimeout(() => { syncShortcut(attempt + 1) }, 500)
          }
        })
      }
      syncShortcut(0)
    }

    exports.name = name
    exports.inject = inject
    exports.apply = apply
    // Test seam: the page's own harness renders these without a browser.
    exports.__parts = {
      SettingsRoot,
      CreateDialog,
      ImportDialog,
      EditDialog,
      DetailDialog,
      ConfirmDialog,
      SkillCard,
      Field,
      Switch,
      Dialog,
      HubPage,
      HubGlyph,
      setSidebarShortcut: (on) => applySidebarShortcut(on),
    }
    return module.exports
  },
})
