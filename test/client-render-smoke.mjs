// Render smoke test for the dsh-skills-manage browser half, without a browser:
// a minimal React stand-in renders component trees so typos and undefined
// references in the render paths fail here instead of in the settings panel.
// Run: node test/client-render-smoke.mjs

import { readFile } from 'node:fs/promises'

let hookIndex = 0
let stateInjection = undefined

function resolveInitial(value) {
  return typeof value === 'function' ? value() : value
}

const React = {
  Fragment: Symbol.for('react.fragment'),
  createElement(type, props, ...children) {
    const kids = children.length === 0 ? undefined : children.length === 1 ? children[0] : children
    return { type, props: { ...(props ?? {}), ...(kids === undefined ? {} : { children: kids }) }, children }
  },
  useState(initial) {
    const index = hookIndex++
    if (stateInjection !== undefined && Object.prototype.hasOwnProperty.call(stateInjection, index)) {
      return [stateInjection[index], () => {}]
    }
    return [resolveInitial(initial), () => {}]
  },
  useEffect() {},
  useRef(value) {
    return { current: value }
  },
  useCallback(callback) {
    return callback
  },
  isValidElement(value) {
    return value !== null && typeof value === 'object' && 'type' in value && 'props' in value
  },
}

globalThis.window = {
  __ModuleLoader__: {
    load(registration) {
      globalThis.__smRegistration = registration
    },
  },
}
// The module reads localStorage at boot for the sidebar preference.
globalThis.localStorage = {
  getItem() { return null },
  setItem() {},
}

const moduleUrl = new URL('../client.js', import.meta.url).href
await import(moduleUrl)

const registration = globalThis.__smRegistration
// The browser module id must be the manifest package name: client-modules
// matches a factory to its graph row by resolved package name, and a short
// alias never registers, so the row fails with "loaded without registering".
const { name: packageName } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
if (registration === undefined || registration.id !== packageName) {
  throw new Error(`client bundle registered "${registration?.id}", expected package name "${packageName}"`)
}

let dictionary = {}
const registrations = {}
const ctx = {
  effect(callback) {
    const disposer = callback()
    return disposer ?? (() => {})
  },
  locale: {
    register(_ns, dicts) {
      dictionary = dicts.zh ?? {}
      return () => {}
    },
    bind() {
      return (key, params) => {
        const template = dictionary[key] ?? key
        if (params === undefined) return template
        return template.replace(/\{(\w+)\}/g, (whole, token) => (params[token] === undefined ? whole : String(params[token])))
      }
    },
    subscribe() {
      return () => {}
    },
  },
  slots: {
    inject(_key, callback) {
      const disposer = callback()
      return () => { if (typeof disposer === 'function') disposer() }
    },
    register(options, component) {
      registrations[options.name] = { options, component }
      return () => { delete registrations[options.name] }
    },
  },
}

const ui = registration.factory((specifier) => {
  if (specifier === 'react') return React
  throw new Error('unexpected require ' + specifier)
})

const styleTag = { id: 'dsh-skills-manage-styles', textContent: 'old rules' }
globalThis.document = {
  getElementById: (id) => (id === 'dsh-skills-manage-styles' ? styleTag : null),
  createElement: () => ({}),
  head: { appendChild() {} },
}
globalThis.fetch = () => new Promise(() => {})

ui.apply(ctx)

const assert = (condition, label, extra) => {
  if (!condition) {
    throw new Error('ASSERT ' + label + (extra === undefined ? '' : '\n' + JSON.stringify(extra).slice(0, 1200)))
  }
  console.log('ok -', label)
}

assert(styleTag.textContent.includes('.skills-manage-page'), 'stylesheet is installed and refreshed')
assert(styleTag.textContent.includes('.skills-manage-switch'), 'switch styles are present')
assert(styleTag.textContent.includes('.skills-manage-dialog'), 'dialog styles are present')
assert(styleTag.textContent.includes('var(--dsw-static-blue-600, #2563eb) !important'), 'primary fill is pinned against host styles')
assert(styleTag.textContent.includes(':focus-visible'), 'keyboard focus is visible')
assert(registrations['settings.section']?.component !== undefined, 'section component exists')
assert(typeof ui.__parts.SettingsRoot === 'function', 'primary controls are rendered through the shared Button')

assert(registrations['settings.section']?.options?.id === 'skills-manage', 'settings section registered')
assert(registrations['settings.section']?.options?.order === 32, 'settings section order')
assert(registrations['settings.section']?.options?.label?.() === 'Skill管理器', 'settings section label uses the new name')
assert(registrations.main?.options?.key === 'skills-manage', 'main panel registered')
assert(registrations['sidebar.panellist']?.options?.id === 'skills-manage', 'sidebar entry registered by default')
assert(registrations['sidebar.panellist']?.options?.label?.() === 'Skill管理器', 'sidebar label uses the new name')

// The switch must add and remove the sidebar entry through the module face.
ui.__parts.setSidebarShortcut(false)
assert(registrations['sidebar.panellist'] === undefined, 'sidebar entry removed when switched off')
ui.__parts.setSidebarShortcut(true)
assert(registrations['sidebar.panellist']?.options?.id === 'skills-manage', 'sidebar entry restored when switched on')

function collect(node, acc) {
  if (node === null || node === undefined || node === false || node === true) return
  if (Array.isArray(node)) {
    for (const child of node) collect(child, acc)
    return
  }
  if (typeof node === 'string' || typeof node === 'number') {
    acc.text.push(String(node))
    return
  }
  if (typeof node !== 'object') return
  if (node.type === React.Fragment) {
    collect(node.children, acc)
    return
  }
  if (typeof node.type === 'function') {
    collect(node.type(node.props), acc)
    return
  }
  const className = node.props?.className
  if (typeof className === 'string') acc.classes.push(className)
  if (typeof node.type === 'string') acc.tags.push(node.type)
  const children = node.children !== undefined && node.children.length > 0 ? node.children : node.props?.children
  collect(children, acc)
}

function renderTree(component, props, injection) {
  hookIndex = 0
  stateInjection = injection
  const tree = component(props)
  const acc = { classes: [], text: [], tags: [] }
  hookIndex = 0
  stateInjection = undefined
  collect(tree, acc)
  return { tree, classes: acc.classes, text: acc.text.join(' '), tags: acc.tags }
}

const parts = ui.__parts
assert(parts !== undefined, 'test seam is exported')

const sampleState = {
  ok: true,
  skills: [
    {
      name: 'dev-god',
      description: '编程大神：面向复杂真实项目的高阶全栈编程助手。',
      whenToUse: '',
      enabled: true,
      modelInvocable: true,
      userInvocable: true,
      source: 'user-dsh',
      provider: 'filesystem',
      path: 'C:\\Users\\Administrator\\.dsh\\skills\\dev-god\\SKILL.md',
      editable: true,
      removable: true,
      managed: false,
    },
    {
      name: 'off-skill',
      description: 'A disabled skill.',
      whenToUse: '',
      enabled: false,
      modelInvocable: false,
      userInvocable: false,
      source: 'custom',
      provider: 'skills-manage',
      path: 'D:\\skills\\off-skill\\SKILL.md',
      editable: true,
      removable: true,
      managed: true,
    },
    {
      name: 'packaged-skill',
      description: 'Lives in the asar.',
      whenToUse: '',
      enabled: true,
      modelInvocable: true,
      userInvocable: true,
      source: 'bundled',
      provider: 'filesystem',
      path: 'D:\\dsh\\resources\\app.asar\\x\\SKILL.md',
      editable: false,
      removable: false,
      managed: false,
    },
  ],
  complete: true,
  warnings: [],
  preferences: { sidebarShortcut: true, storeDir: '' },
  storeDir: 'C:\\Users\\Administrator\\.dsh\\skills',
  defaultStoreDir: 'C:\\Users\\Administrator\\.dsh\\skills',
  roots: [
    { source: 'user-dsh', label: '用户技能目录', path: 'C:\\Users\\Administrator\\.dsh\\skills' },
    { source: 'custom', label: '自定义存储目录', path: 'D:\\skills' },
  ],
  capabilities: { registry: true, create: true, toggle: true, remove: true },
}

// SettingsRoot's hook order is:
//   0 locale tick, 1 state, 2 error, 3 notice, 4 busy,
//   5 query, 6 filter, 7 storeDraft, 8 dialog, 9 dialogError, 10 detail.
const settingsHooks = (state, extra = {}) => ({ 1: state, 7: state?.storeDir ?? null, ...extra })

// 1. Loaded state: the page renders the inventory.
{
  const view = renderTree(parts.SettingsRoot, {}, settingsHooks(sampleState))
  assert(view.text.includes('dev-god'), 'inventory lists the first skill')
  assert(view.text.includes('off-skill'), 'inventory lists the disabled skill')
  assert(view.text.includes('packaged-skill'), 'inventory lists the packaged skill')
  assert(view.text.includes('共 3 个技能'), 'summary counts every skill')
  assert(view.text.includes('2 个已启用'), 'summary counts enabled skills')
  assert(view.text.includes('1 个已停用'), 'summary counts disabled skills')
  assert(view.classes.includes('skills-manage-switch'), 'shortcut switch renders')
  assert(view.classes.includes('skills-manage-card'), 'skill cards render')
  assert(view.text.includes('用户技能目录'), 'scanned roots are listed')
}

// 2. Empty state.
{
  const empty = { ...sampleState, skills: [], roots: [] }
  const view = renderTree(parts.SettingsRoot, {}, settingsHooks(empty))
  assert(view.text.includes('还没有发现任何技能'), 'empty state explains what to do')
}

// 3. Loading state.
{
  const view = renderTree(parts.SettingsRoot, {}, settingsHooks(null))
  assert(view.text.includes('正在读取技能目录'), 'loading state renders')
}

// 4. Warnings render.
{
  const warned = { ...sampleState, warnings: ['无法读取目录 X'] }
  const view = renderTree(parts.SettingsRoot, {}, settingsHooks(warned))
  assert(view.text.includes('无法读取目录 X'), 'warnings are surfaced')
}

// 5. Search filtering hides non-matching skills.
{
  const view = renderTree(parts.SettingsRoot, {}, settingsHooks(sampleState, { 5: 'off-skill' }))
  assert(view.text.includes('off-skill'), 'search keeps the match')
  assert(view.text.includes('dev-god') === false, 'search hides the non-match')
}

// 6. The disabled filter.
{
  const view = renderTree(parts.SettingsRoot, {}, settingsHooks(sampleState, { 6: 'disabled' }))
  assert(view.text.includes('off-skill'), 'disabled filter keeps the disabled skill')
  assert(view.text.includes('dev-god') === false, 'disabled filter hides the enabled skill')
}

// 7. Each dialog renders with its fields.
{
  const create = renderTree(parts.CreateDialog, { open: true, state: sampleState, busy: false, error: '', onClose() {}, onSubmit() {} })
  assert(create.text.includes('新建技能'), 'create dialog title')
  assert(create.text.includes('技能名称'), 'create dialog has a name field')
  assert(create.text.includes('描述'), 'create dialog has a description field')
  assert(create.text.includes('操作说明'), 'create dialog has a body field')
  assert(create.tags.includes('textarea'), 'create dialog uses textareas')

  const imp = renderTree(parts.ImportDialog, { open: true, busy: false, error: '', onClose() {}, onSubmit() {} })
  assert(imp.text.includes('导入技能'), 'import dialog title')
  assert(imp.text.includes('将技能目录拖到此处'), 'import dialog has a directory drop target')
  assert(imp.text.includes('浏览目录'), 'import dialog has a directory picker')
  assert(imp.tags.includes('input'), 'import dialog has a file input')

  const edit = renderTree(parts.EditDialog, {
    open: true,
    skill: sampleState.skills[0],
    busy: false,
    error: '',
    onClose() {},
    onSubmit() {},
  })
  assert(edit.text.includes('编辑技能'), 'edit dialog title')
  assert(edit.text.includes('dev-god'), 'edit dialog names the skill')

  const detail = renderTree(parts.DetailDialog, {
    open: true,
    detail: {
      skill: {
        name: 'dev-god',
        description: 'desc',
        whenToUse: '',
        content: '## Body',
        path: 'C:\\x\\SKILL.md',
        source: 'user-dsh',
        provider: 'filesystem',
        frontmatter: 'name: dev-god',
        editable: true,
      },
    },
    busy: false,
    error: '',
    onClose() {},
  })
  assert(detail.text.includes('Frontmatter'), 'detail dialog shows the frontmatter')
  assert(detail.text.includes('name: dev-god'), 'detail dialog shows frontmatter text')
  assert(detail.text.includes('## Body'), 'detail dialog shows the body')

  const detailLoading = renderTree(parts.DetailDialog, { open: true, detail: null, busy: false, error: '', onClose() {} })
  assert(detailLoading.text.includes('正在读取技能目录'), 'detail dialog shows loading before the document arrives')

  const confirm = renderTree(parts.ConfirmDialog, {
    open: true,
    skill: sampleState.skills[0],
    busy: false,
    error: '',
    onClose() {},
    onConfirm() {},
  })
  assert(confirm.text.includes('删除技能'), 'confirm dialog title')
  assert(confirm.text.includes('dev-god'), 'confirm dialog names the skill')
  assert(confirm.text.includes('SKILL.md'), 'confirm dialog shows the exact path')
}

// 8. The card renders the right affordances per skill.
{
  const enabled = renderTree(parts.SkillCard, {
    skill: sampleState.skills[0],
    busy: false,
    onToggle() {},
    onEdit() {},
    onDelete() {},
    onDetail() {},
  })
  assert(enabled.text.includes('停用'), 'an enabled skill offers disable')
  assert(enabled.text.includes('用户目录'), 'the source label is localized')

  const disabled = renderTree(parts.SkillCard, {
    skill: sampleState.skills[1],
    busy: false,
    onToggle() {},
    onEdit() {},
    onDelete() {},
    onDetail() {},
  })
  assert(disabled.text.includes('启用'), 'a disabled skill offers enable')
  assert(disabled.text.includes('已停用'), 'a disabled skill is badged')

  const packaged = renderTree(parts.SkillCard, {
    skill: sampleState.skills[2],
    busy: false,
    onToggle() {},
    onEdit() {},
    onDelete() {},
    onDetail() {},
  })
  assert(packaged.text.includes('只读'), 'a packaged skill is marked read-only')
}

// 9. The main panel wraps the same surface.
{
  const view = renderTree(parts.HubPage, {}, settingsHooks(sampleState))
  assert(view.text.includes('Skill管理器'), 'the main panel shows its title')
  assert(view.classes.includes('skills-manage-page'), 'the main panel uses the page class')
}

// 10. The dictionary loaded.
{
  assert(typeof dictionary.lead === 'string' && dictionary.lead !== '', 'zh dictionary loaded')
}

console.log('\nall client render checks passed')
