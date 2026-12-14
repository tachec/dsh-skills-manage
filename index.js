/**
 * dsh-skills-manage — Host half.
 *
 * One authenticated same-origin JSON endpoint the Settings page drives:
 *
 *   GET  /dsh-skills-manage/api   → the complete management snapshot
 *   POST /dsh-skills-manage/api   → { action, ... } and the snapshot after the change
 *
 * The inventory is built by scanning the skill roots on this machine — the same
 * roots the stock filesystem provider uses — and then merged with the live
 * `ctx.skills` catalog, so package-provided and preset-scoped skills appear
 * beside the ones on disk. Scanning the roots directly is deliberate: the
 * filesystem provider is normally mounted per agent preset, so a host-level
 * registry read alone would miss the user's own skills.
 *
 * Enablement is read from the two invocation frontmatter keys the provider
 * honours, and toggling rewrites exactly those keys.
 *
 * Created skills are written into the plugin's configurable store directory,
 * which is served by a borrowed provider this plugin registers on `ctx.skills`,
 * so a new skill enters the catalog without a restart or a profile edit.
 *
 * No model-facing tool is registered: the page is the only caller.
 */

import { lstat, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'

const ROUTE = '/dsh-skills-manage/api'
const PROVIDER_NAME = 'skills-manage'
const STORE_RANK = 300
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const MAX_BODY_BYTES = 16 * 1024 * 1024
const MAX_SKILL_BYTES = 1024 * 1024
const MAX_IMPORT_FILES = 200
const MAX_IMPORT_FILE_BYTES = 2 * 1024 * 1024
const MAX_IMPORT_TOTAL_BYTES = 10 * 1024 * 1024
const MAX_SCAN_ENTRIES = 500

const DISABLE_MODEL = 'disable-model-invocation'
const USER_INVOCABLE = 'user-invocable'

/** Page preferences owned by this plugin: the sidebar switch and the store. */
const DEFAULT_PREFERENCES = { sidebarShortcut: true, storeDir: '' }
let preferencesCache = null
let preferencesChain = Promise.resolve()

/** The provider registration's invalidation handle, set while it is installed. */
let invalidateCatalog = null

// ===========================================================================
// Home paths — resolved the way the stock filesystem provider does
// ===========================================================================

function envPath(name) {
  const value = process.env[name]
  if (typeof value === 'string' && value.trim() !== '') return value
  return undefined
}

function dshHome() {
  return envPath('DSH_HOME') ?? join(homedir(), '.dsh')
}

function agentsHome() {
  return envPath('DSH_AGENTS_HOME') ?? join(homedir(), '.agents')
}

function userSkillRoot() {
  return join(dshHome(), 'skills')
}

function bundledSkillRoot() {
  return envPath('DSH_BUNDLED_SKILL_DIR')
}

function preferencesFile() {
  return join(dshHome(), 'dsh-skills-manage', 'preferences.json')
}

/** Create a refusal the browser renders as a message instead of a crash. */
function fail(code, message, details) {
  const error = new Error(message)
  error.code = code
  if (details !== undefined) error.details = details
  return error
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

// ===========================================================================
// Preferences
// ===========================================================================

async function readPreferences() {
  if (preferencesCache !== null) return preferencesCache
  try {
    const text = await readFile(preferencesFile(), 'utf8')
    const parsed = JSON.parse(text.replace(/^\uFEFF/, ''))
    const source = parsed !== null && typeof parsed === 'object' ? parsed : {}
    preferencesCache = {
      sidebarShortcut: source.sidebarShortcut === false ? false : true,
      storeDir: typeof source.storeDir === 'string' ? source.storeDir : '',
    }
  } catch {
    preferencesCache = { ...DEFAULT_PREFERENCES }
  }
  return preferencesCache
}

async function writePreferences(patch) {
  const current = await readPreferences()
  const next = { ...current, ...patch }
  const previous = preferencesCache
  preferencesCache = next
  const run = async () => {
    const file = preferencesFile()
    await mkdir(dirname(file), { recursive: true })
    const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
    await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    await rename(temporary, file)
  }
  const task = preferencesChain.then(run, run)
  preferencesChain = task.catch(() => {})
  try {
    await task
  } catch (error) {
    preferencesCache = previous
    throw fail('preferences-write-failed', `保存页面偏好失败：${messageOf(error)}`)
  }
  return next
}

/** The store directory in effect, as an absolute path. */
async function storeDirOf() {
  const preferences = await readPreferences()
  const configured = preferences.storeDir.trim()
  return configured === '' ? userSkillRoot() : resolve(configured)
}

// ===========================================================================
// Frontmatter
// ===========================================================================

const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

function splitFrontmatter(text) {
  const match = FRONTMATTER.exec(text)
  if (match === null) return { head: null, body: text }
  return { head: match[1], body: text.slice(match[0].length) }
}

/** Read one top-level scalar from a frontmatter block. */
function frontmatterValue(head, key) {
  if (head === null) return undefined
  const pattern = new RegExp(`^${key}[ \\t]*:[ \\t]*(.*)$`, 'mi')
  const match = pattern.exec(head)
  if (match === null) return undefined
  let value = match[1].trim()
  if (value === '') return ''
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1)
  }
  return value
}

const TRUE_WORDS = new Set(['true', 'yes', 'on', '1'])
const FALSE_WORDS = new Set(['false', 'no', 'off', '0'])

/** Resolve a boolean key with the provider's strict grammar. */
function frontmatterBoolean(head, key) {
  const raw = frontmatterValue(head, key)
  if (raw === undefined || raw === '') return undefined
  const word = raw.toLowerCase()
  if (TRUE_WORDS.has(word)) return true
  if (FALSE_WORDS.has(word)) return false
  return undefined
}

/**
 * Rewrite both invocation keys: an explicit refusal when disabled, otherwise
 * remove them so the provider's omitted-field default (permit) applies.
 */
function applyInvocation(head, disabled) {
  const kept = (head ?? '')
    .split(/\r?\n/)
    .filter((line) => {
      const key = /^([A-Za-z0-9_-]+)[ \t]*:/.exec(line)
      if (key === null) return true
      const name = key[1].toLowerCase()
      return name !== DISABLE_MODEL && name !== USER_INVOCABLE
    })
  if (disabled) {
    kept.push(`${DISABLE_MODEL}: true`)
    kept.push(`${USER_INVOCABLE}: false`)
  }
  return kept.join('\n')
}

/** Serialize a single-line YAML scalar. */
function yamlScalar(value) {
  const text = String(value ?? '').replace(/\r?\n/g, ' ').trim()
  if (text === '') return '""'
  if (/^[A-Za-z0-9\u4e00-\u9fff][^:#\n]*$/.test(text) && !/^(true|false|yes|no|on|off|null|~)$/i.test(text)) {
    return text
  }
  return JSON.stringify(text)
}

// ===========================================================================
// Roots and discovery
// ===========================================================================

/** The working directory used to resolve project-scoped roots. */
function viewCwd(ctx) {
  try {
    const service = ctx.get('workingDirectory')
    const value = service?.defaultDirectory
    if (typeof value === 'string' && value !== '') return value
  } catch { /* optional service */ }
  try {
    return process.cwd()
  } catch {
    return undefined
  }
}

/** Every root this page scans, in precedence order. */
async function scanRoots(ctx) {
  const roots = []
  const cwd = viewCwd(ctx)
  if (typeof cwd === 'string' && cwd !== '') {
    roots.push({ source: 'project-dsh', provider: 'filesystem', label: '项目 .dsh/skills', path: join(cwd, '.dsh', 'skills') })
    roots.push({ source: 'project-agents', provider: 'filesystem', label: '项目 .agents/skills', path: join(cwd, '.agents', 'skills') })
  }
  const store = await storeDirOf()
  if (resolve(store) !== resolve(userSkillRoot())) {
    roots.push({ source: 'custom', provider: PROVIDER_NAME, label: '自定义存储目录', path: store })
  }
  roots.push({ source: 'user-dsh', provider: 'filesystem', label: '用户技能目录', path: userSkillRoot() })
  roots.push({ source: 'user-agents', provider: 'filesystem', label: '共享 agents 目录', path: join(agentsHome(), 'skills') })
  const bundled = bundledSkillRoot()
  if (bundled !== undefined) {
    roots.push({ source: 'bundled', provider: 'filesystem', label: '内置技能目录', path: bundled })
  }
  return roots
}

/** Locate the instruction file of one root entry. */
async function entryFile(root, name) {
  const bundle = join(root, name, 'SKILL.md')
  try {
    if ((await stat(bundle)).isFile()) return { file: bundle, bundle: true }
  } catch { /* not a directory bundle */ }
  const flat = join(root, `${name}.md`)
  try {
    if ((await stat(flat)).isFile()) return { file: flat, bundle: false }
  } catch { /* not a flat file */ }
  return undefined
}

/** Entry names directly under one root, one level deep. */
async function rootEntryNames(root, warnings) {
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch (error) {
    if (error?.code !== 'ENOENT') warnings.push(`无法读取目录 ${root}：${messageOf(error)}`)
    return []
  }
  const names = []
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    if (entry.isDirectory()) {
      if (SKILL_NAME.test(entry.name)) names.push(entry.name)
      continue
    }
    if (!entry.isFile()) continue
    const match = /^(.+)\.md$/i.exec(entry.name)
    if (match === null) continue
    if (SKILL_NAME.test(match[1])) names.push(match[1])
  }
  return [...new Set(names)].sort()
}

/** Parse one on-disk skill, or nothing when it is not a usable skill. */
async function readDiskSkill(file, fallbackName, meta) {
  let text
  try {
    const info = await stat(file)
    if (!info.isFile() || info.size > MAX_SKILL_BYTES) return undefined
    text = await readFile(file, 'utf8')
  } catch {
    return undefined
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  const { head, body } = splitFrontmatter(text)
  const declared = frontmatterValue(head, 'name')
  const name = declared !== undefined && declared !== '' ? declared : fallbackName
  if (typeof name !== 'string' || !SKILL_NAME.test(name)) return undefined
  const description = frontmatterValue(head, 'description')
  if (description === undefined || description === '') return undefined
  const whenToUse = frontmatterValue(head, 'whenToUse')
  const modelFlag = frontmatterBoolean(head, DISABLE_MODEL)
  const userFlag = frontmatterBoolean(head, USER_INVOCABLE)
  return {
    name,
    description,
    whenToUse: whenToUse !== undefined && whenToUse !== '' ? whenToUse : '',
    enabled: modelFlag !== true,
    modelInvocable: modelFlag !== true,
    userInvocable: userFlag !== false,
    source: meta.source,
    provider: meta.provider,
    path: file,
    content: body.replace(/^\r?\n/, ''),
    editable: writable(file),
    removable: writable(file),
    managed: meta.provider === PROVIDER_NAME,
  }
}

/** Whether this page may modify a path. */
function writable(file) {
  if (typeof file !== 'string' || file === '') return false
  if (!isAbsolute(file)) return false
  if (file.toLowerCase().includes('app.asar')) return false
  return true
}

/** Scan every root; the first root that declares a name wins. */
async function collectDiskSkills(ctx, warnings) {
  const roots = await scanRoots(ctx)
  const byName = new Map()
  let seen = 0
  for (const root of roots) {
    const names = await rootEntryNames(root.path, warnings)
    for (const name of names) {
      if (seen >= MAX_SCAN_ENTRIES) break
      seen += 1
      const found = await entryFile(root.path, name)
      if (found === undefined) continue
      const skill = await readDiskSkill(found.file, name, {
        source: root.source,
        provider: root.provider,
      })
      if (skill === undefined) continue
      if (byName.has(skill.name)) continue
      byName.set(skill.name, skill)
    }
  }
  return byName
}

// ===========================================================================
// Store provider: the plugin's own writable skill root
// ===========================================================================

/** The borrowed provider the registry calls for the store directory. */
function createStoreProvider() {
  return {
    name: PROVIDER_NAME,
    async list(options) {
      const root = await storeDirOf()
      // The stock filesystem provider already scans the user root; listing it
      // twice would only produce duplicate candidates.
      if (resolve(root) === resolve(userSkillRoot())) return { candidates: [], complete: true }
      const warnings = []
      const names = await rootEntryNames(root, warnings)
      const candidates = []
      for (const name of names.slice(0, MAX_SCAN_ENTRIES)) {
        if (options?.signal?.aborted === true) break
        const found = await entryFile(root, name)
        if (found === undefined) continue
        const skill = await readDiskSkill(found.file, name, { source: 'custom', provider: PROVIDER_NAME })
        if (skill === undefined) continue
        candidates.push({
          path: skill.path,
          name: skill.name,
          description: skill.description,
          ...(skill.whenToUse !== '' ? { whenToUse: skill.whenToUse } : {}),
          invocation: { modelInvocable: skill.modelInvocable, userInvocable: skill.userInvocable },
          source: 'custom',
          provider: PROVIDER_NAME,
          rank: STORE_RANK,
          locator: { file: skill.path },
        })
      }
      return { candidates, complete: true }
    },
    async get(candidate) {
      const file = candidate?.locator?.file
      if (typeof file !== 'string') return undefined
      const text = await readFile(file, 'utf8')
      const normalized = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
      const { body } = splitFrontmatter(normalized)
      return {
        path: candidate.path,
        name: candidate.name,
        description: candidate.description,
        ...(candidate.whenToUse !== undefined ? { whenToUse: candidate.whenToUse } : {}),
        invocation: candidate.invocation,
        source: 'custom',
        provider: PROVIDER_NAME,
        content: body.replace(/^\r?\n/, ''),
      }
    },
  }
}

// ===========================================================================
// Inventory
// ===========================================================================

function registryOf(ctx) {
  try {
    return ctx.get('skills')
  } catch {
    return undefined
  }
}

/** Add live catalog entries that no scanned root produced. */
async function mergeRegistry(ctx, disk, warnings) {
  const registry = registryOf(ctx)
  if (registry === undefined) {
    warnings.push('技能注册表（ctx.skills）不可用，只显示磁盘上的技能。')
    return false
  }
  let snapshot
  try {
    snapshot = await registry.snapshot({ cwd: viewCwd(ctx) })
  } catch (error) {
    warnings.push(`读取技能注册表失败：${messageOf(error)}`)
    return false
  }
  for (const summary of snapshot.skills) {
    if (disk.has(summary.name)) continue
    const path = typeof summary.path === 'string' ? summary.path : ''
    disk.set(summary.name, {
      name: summary.name,
      description: summary.description,
      whenToUse: summary.whenToUse ?? '',
      enabled: summary.invocation.modelInvocable !== false,
      modelInvocable: summary.invocation.modelInvocable !== false,
      userInvocable: summary.invocation.userInvocable !== false,
      source: String(summary.source ?? ''),
      provider: String(summary.provider ?? 'runtime'),
      path,
      content: '',
      editable: writable(path),
      removable: writable(path),
      managed: summary.provider === PROVIDER_NAME,
    })
  }
  return snapshot.complete !== false
}

/** Build the complete page snapshot. */
async function buildState(ctx, options = {}) {
  const warnings = []
  if (options.refresh === true && invalidateCatalog !== null) invalidateCatalog()
  const disk = await collectDiskSkills(ctx, warnings)
  const complete = await mergeRegistry(ctx, disk, warnings)
  const skills = [...disk.values()].sort((left, right) => left.name.localeCompare(right.name))
  for (const skill of skills) delete skill.content
  return {
    ok: true,
    skills,
    complete,
    warnings,
    preferences: await readPreferences(),
    storeDir: await storeDirOf(),
    defaultStoreDir: userSkillRoot(),
    roots: (await scanRoots(ctx)).map(root => ({ source: root.source, label: root.label, path: root.path })),
    capabilities: {
      registry: registryOf(ctx) !== undefined,
      create: true,
      toggle: true,
      remove: true,
    },
  }
}

// ===========================================================================
// Filesystem guards
// ===========================================================================

function assertSkillName(name) {
  if (typeof name !== 'string' || !SKILL_NAME.test(name)) {
    throw fail('invalid-name', '技能名称只能使用小写字母、数字和连字符，例如 my-skill。')
  }
  return name
}

/**
 * Refuse to delete through a link. `lstat` tests the entry itself, so an
 * ordinary directory under a short (8.3) path component — which `realpath`
 * would expand and then misreport as a link — still passes.
 */
async function assertNoSymlink(target) {
  const resolved = resolve(target)
  let info
  try {
    info = await lstat(resolved)
  } catch (error) {
    throw fail('skill-missing', `无法读取要删除的路径：${messageOf(error)}`)
  }
  if (info.isSymbolicLink()) {
    throw fail('symlinked-skill', `技能位于符号链接后面，为安全起见不在这里删除：${target}`)
  }
  return resolved
}

/** Find the on-disk instruction file that owns one skill name. */
async function resolveSkillFile(ctx, name) {
  assertSkillName(name)
  const warnings = []
  const disk = await collectDiskSkills(ctx, warnings)
  const found = disk.get(name)
  if (found !== undefined) {
    if (!found.editable) throw fail('read-only', `技能 ${name} 位于只读位置，无法在这里修改。`)
    return { file: found.path, skill: found }
  }
  const registry = registryOf(ctx)
  if (registry !== undefined) {
    try {
      const definition = await registry.get(name, { cwd: viewCwd(ctx) })
      if (definition !== undefined && writable(definition.path)) {
        return {
          file: definition.path,
          skill: { name: definition.name, description: definition.description, editable: true },
        }
      }
    } catch (error) {
      throw fail('skill-read-failed', `读取技能 ${name} 失败：${messageOf(error)}`)
    }
  }
  throw fail('skill-missing', `没有找到可编辑的本地技能 ${name}。`)
}

async function readSkillText(file) {
  const info = await stat(file)
  if (info.size > MAX_SKILL_BYTES) throw fail('skill-too-large', '技能文件超过 1 MiB，已拒绝处理。')
  const text = await readFile(file, 'utf8')
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

// ===========================================================================
// Actions
// ===========================================================================

/** Create a directory-bundle skill in the store. */
async function createSkill(ctx, body) {
  const name = assertSkillName(typeof body.name === 'string' ? body.name.trim() : '')
  const store = await storeDirOf()
  if (await entryFile(store, name) !== undefined) {
    throw fail('skill-exists', `存储目录中已经存在技能 ${name}。`)
  }
  const disk = await collectDiskSkills(ctx, [])
  if (disk.has(name)) throw fail('skill-exists', `已经有一个名为 ${name} 的技能，请换一个名称。`)
  const description = typeof body.description === 'string' ? body.description.trim() : ''
  if (description === '') throw fail('missing-description', '技能描述不能为空。')
  const whenToUse = typeof body.whenToUse === 'string' ? body.whenToUse.trim() : ''
  const instructions = typeof body.instructions === 'string' ? body.instructions.trim() : ''
  const directory = join(store, name)
  await mkdir(directory, { recursive: true })
  const lines = ['---', `name: ${yamlScalar(name)}`, `description: ${yamlScalar(description)}`]
  if (whenToUse !== '') lines.push(`whenToUse: ${yamlScalar(whenToUse)}`)
  lines.push('---', '', `# ${name}`, '')
  lines.push(instructions === '' ? '在这里写下这个技能的操作步骤。' : instructions, '')
  const file = join(directory, 'SKILL.md')
  await writeFile(file, lines.join('\n'), 'utf8')
  if (invalidateCatalog !== null) invalidateCatalog()
  return { path: file, name }
}

/** Windows rejects these names, including forms with an extension. */
const WINDOWS_DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

/** Validate and decode one uploaded directory entry before anything is written. */
function decodeImportFiles(input) {
  if (!Array.isArray(input) || input.length === 0) throw fail('empty-document', '请选择一个包含 SKILL.md 的技能目录。')
  if (input.length > MAX_IMPORT_FILES) throw fail('too-many-files', `一次最多导入 ${MAX_IMPORT_FILES} 个文件。`)
  const files = new Map()
  let total = 0
  for (const item of input) {
    if (item === null || typeof item !== 'object') throw fail('invalid-file', '上传文件条目无效。')
    const path = typeof item.path === 'string' ? item.path.replace(/\\/g, '/') : ''
    if (path === '' || path.length > 512 || path.startsWith('/') || /^[A-Za-z]:/.test(path)) {
      throw fail('invalid-file-path', `上传文件路径无效：${path || '(empty)'}`)
    }
    const segments = path.split('/')
    if (segments.some(part => part === '' || part === '.' || part === '..' || part.startsWith('.'))) {
      throw fail('invalid-file-path', `上传文件路径无效：${path}`)
    }
    if (segments.some(part => WINDOWS_DEVICE_NAME.test(part) || /[\u0000-\u001f<>:"|?*]/.test(part) || /[. ]$/.test(part))) {
      throw fail('invalid-file-path', `文件名在当前系统不可用：${path}`)
    }
    const alias = segments.map(part => part.toLowerCase().replace(/[. ]+$/, '')).join('/')
    if (files.has(alias)) throw fail('duplicate-file', `上传目录中有重复或冲突的文件：${path}`)
    if (typeof item.encoding !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(item.encoding)) {
      throw fail('invalid-file-encoding', `文件不是有效的 Base64：${path}`)
    }
    const bytes = Buffer.from(item.encoding, 'base64')
    if (bytes.length === 0 && item.encoding !== '') throw fail('invalid-file-encoding', `文件不是有效的 Base64：${path}`)
    if (bytes.length > MAX_IMPORT_FILE_BYTES) throw fail('file-too-large', `单个文件不能超过 2 MiB：${path}`)
    total += bytes.length
    if (total > MAX_IMPORT_TOTAL_BYTES) throw fail('import-too-large', '导入目录总大小不能超过 10 MiB。')
    files.set(alias, { path, bytes })
  }
  return files
}

/** Import a complete uploaded skill directory into the store. */
async function importSkill(ctx, body) {
  const files = decodeImportFiles(body.files)
  const instruction = files.get('skill.md')?.bytes
  if (instruction === undefined) throw fail('missing-skill-file', '所选目录的根目录必须包含 SKILL.md。')
  if (instruction.length > MAX_SKILL_BYTES) throw fail('skill-too-large', 'SKILL.md 不能超过 1 MiB。')
  const text = instruction.toString('utf8').replace(/^\uFEFF/, '')
  const { head } = splitFrontmatter(text)
  if (head === null) throw fail('missing-frontmatter', 'SKILL.md 必须以 YAML frontmatter（--- 包裹）开头。')
  const name = assertSkillName(frontmatterValue(head, 'name') ?? '')
  const description = frontmatterValue(head, 'description')
  if (description === undefined || description === '') throw fail('missing-description', 'frontmatter 缺少 description。')
  const store = await storeDirOf()
  if (await entryFile(store, name) !== undefined) {
    throw fail('skill-exists', `存储目录中已经存在技能 ${name}。`)
  }
  const disk = await collectDiskSkills(ctx, [])
  if (disk.has(name)) throw fail('skill-exists', `已经有一个名为 ${name} 的技能，请换一个名称。`)
  const directory = join(store, name)
  let created = false
  try {
    await mkdir(directory, { recursive: false })
    created = true
    for (const { path, bytes } of files.values()) {
      const file = resolve(directory, ...path.split('/'))
      if (relative(directory, file).startsWith('..') || isAbsolute(relative(directory, file))) {
        throw fail('invalid-file-path', `上传文件路径无效：${path}`)
      }
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, bytes, { flag: 'wx' })
    }
  } catch (error) {
    if (created) await rm(directory, { recursive: true, force: true }).catch(() => {})
    throw fail('import-write-failed', `导入目录失败：${messageOf(error)}`)
  }
  if (invalidateCatalog !== null) invalidateCatalog()
  return { path: join(directory, 'SKILL.md'), name, files: files.size }
}

/** Replace a skill's description, routing hint, and body. */
async function updateSkill(ctx, body) {
  const name = assertSkillName(typeof body.name === 'string' ? body.name : '')
  const { file } = await resolveSkillFile(ctx, name)
  const current = await readSkillText(file)
  const { head, body: existingBody } = splitFrontmatter(current)
  const description = typeof body.description === 'string' ? body.description.trim() : ''
  const whenToUse = typeof body.whenToUse === 'string' ? body.whenToUse.trim() : ''
  const instructions = typeof body.instructions === 'string' ? body.instructions : undefined
  if (description === '' && whenToUse === '' && instructions === undefined) {
    throw fail('nothing-to-update', '没有需要保存的修改。')
  }
  const resolvedDescription = description !== '' ? description : (frontmatterValue(head, 'description') ?? '')
  if (resolvedDescription === '') throw fail('missing-description', '技能描述不能为空。')
  const disabled = frontmatterBoolean(head, DISABLE_MODEL) === true
  const keptLines = applyInvocation(head, disabled) === '' ? [] : applyInvocation(head, disabled).split('\n')
  const nextLines = []
  let wroteDescription = false
  let wroteWhenToUse = false
  for (const line of keptLines) {
    const key = /^([A-Za-z0-9_-]+)[ \t]*:/.exec(line)
    const keyName = key === null ? '' : key[1].toLowerCase()
    if (keyName === 'description' && description !== '') {
      nextLines.push(`description: ${yamlScalar(description)}`)
      wroteDescription = true
      continue
    }
    if (keyName === 'whentouse' && whenToUse !== '') {
      nextLines.push(`whenToUse: ${yamlScalar(whenToUse)}`)
      wroteWhenToUse = true
      continue
    }
    nextLines.push(line)
  }
  if (!wroteDescription) nextLines.push(`description: ${yamlScalar(resolvedDescription)}`)
  if (!wroteWhenToUse && whenToUse !== '') nextLines.push(`whenToUse: ${yamlScalar(whenToUse)}`)
  if (frontmatterValue(nextLines.join('\n'), 'name') === undefined) {
    nextLines.unshift(`name: ${yamlScalar(name)}`)
  }
  const nextBody = instructions === undefined
    ? existingBody
    : (instructions.trim() === '' ? '\n' : `\n${instructions.trim()}\n`)
  const separator = nextBody === '' ? '\n' : (nextBody.startsWith('\n') ? '' : '\n')
  await writeFile(file, `---\n${nextLines.join('\n')}\n---${separator}${nextBody}`, 'utf8')
  if (invalidateCatalog !== null) invalidateCatalog()
  return { path: file, name }
}

/** Enable or disable one skill by rewriting its invocation keys. */
async function toggleSkill(ctx, body) {
  const name = assertSkillName(typeof body.name === 'string' ? body.name : '')
  if (typeof body.enabled !== 'boolean') throw fail('invalid-enabled', 'enabled 必须是布尔值。')
  const { file } = await resolveSkillFile(ctx, name)
  const current = await readSkillText(file)
  const { head, body: rest } = splitFrontmatter(current)
  if (head === null) throw fail('missing-frontmatter', `技能 ${name} 没有 YAML frontmatter，无法切换启用状态。`)
  const nextHead = applyInvocation(head, body.enabled !== true)
  const separator = rest === '' ? '\n' : (rest.startsWith('\n') ? '' : '\n')
  const next = `---\n${nextHead}\n---${separator}${rest}`
  if (next !== current) await writeFile(file, next, 'utf8')
  if (invalidateCatalog !== null) invalidateCatalog()
  return { name, enabled: body.enabled === true, path: file }
}

/** Delete one skill: its bundle directory, or its flat markdown file. */
async function removeSkill(ctx, body) {
  const name = assertSkillName(typeof body.name === 'string' ? body.name : '')
  const { file } = await resolveSkillFile(ctx, name)
  const target = basename(file) === 'SKILL.md' ? dirname(file) : file
  if (resolve(target) === resolve(dirname(target))) {
    throw fail('unsafe-path', '拒绝删除文件系统根目录。')
  }
  await assertNoSymlink(target)
  await rm(target, { recursive: true, force: true })
  if (invalidateCatalog !== null) invalidateCatalog()
  return { name, removed: target }
}

/** Read one skill's editable document for the detail pane. */
async function readSkill(ctx, body) {
  const name = assertSkillName(typeof body.name === 'string' ? body.name : '')
  const registry = registryOf(ctx)
  let definition
  if (registry !== undefined) {
    try {
      definition = await registry.get(name, { cwd: viewCwd(ctx) })
    } catch (error) {
      throw fail('skill-read-failed', `读取技能 ${name} 失败：${messageOf(error)}`)
    }
  }
  const warnings = []
  const disk = await collectDiskSkills(ctx, warnings)
  const onDisk = disk.get(name)
  if (definition === undefined && onDisk === undefined) {
    throw fail('skill-missing', `没有找到名为 ${name} 的技能。`)
  }
  const file = definition?.path ?? onDisk?.path ?? ''
  let raw = ''
  let head = null
  if (writable(file)) {
    try {
      raw = await readSkillText(file)
      head = splitFrontmatter(raw).head
    } catch { /* the catalog body still renders */ }
  }
  return {
    skill: {
      name,
      description: definition?.description ?? onDisk?.description ?? '',
      whenToUse: definition?.whenToUse ?? onDisk?.whenToUse ?? '',
      content: definition?.content ?? onDisk?.content ?? '',
      path: file,
      source: String(definition?.source ?? onDisk?.source ?? ''),
      provider: String(definition?.provider ?? onDisk?.provider ?? ''),
      frontmatter: head,
      editable: writable(file),
    },
  }
}

/** Validate and persist a new store directory. */
async function setStoreDir(ctx, body) {
  const raw = typeof body.storeDir === 'string' ? body.storeDir.trim() : ''
  if (raw !== '' && !isAbsolute(raw)) throw fail('invalid-store-dir', '存储目录必须是绝对路径。')
  const next = raw === '' ? '' : resolve(raw)
  if (next !== '') {
    try {
      await mkdir(next, { recursive: true })
      if (!(await stat(next)).isDirectory()) throw fail('invalid-store-dir', '该路径不是一个目录。')
      const probe = join(next, `.dsh-skills-manage-${process.pid}.tmp`)
      await writeFile(probe, 'ok', 'utf8')
      await rm(probe, { force: true })
    } catch (error) {
      if (error?.code === 'invalid-store-dir') throw error
      throw fail('store-dir-unusable', `无法使用该目录：${messageOf(error)}`)
    }
  }
  await writePreferences({ storeDir: next })
  if (invalidateCatalog !== null) invalidateCatalog()
  return { storeDir: await storeDirOf() }
}

/** Dispatch one browser action and return its result. */
async function dispatch(ctx, body) {
  const action = typeof body.action === 'string' ? body.action : ''
  switch (action) {
    case 'create': {
      const result = await createSkill(ctx, body)
      return { created: result, state: await buildState(ctx, { refresh: true }) }
    }
    case 'import': {
      const result = await importSkill(ctx, body)
      return { created: result, state: await buildState(ctx, { refresh: true }) }
    }
    case 'update': {
      const result = await updateSkill(ctx, body)
      return { updated: result, state: await buildState(ctx, { refresh: true }) }
    }
    case 'toggle': {
      const result = await toggleSkill(ctx, body)
      return { toggled: result, state: await buildState(ctx, { refresh: true }) }
    }
    case 'remove': {
      const result = await removeSkill(ctx, body)
      return { removed: result, state: await buildState(ctx, { refresh: true }) }
    }
    case 'read':
      return readSkill(ctx, body)
    case 'store-dir': {
      const result = await setStoreDir(ctx, body)
      return { ...result, state: await buildState(ctx, { refresh: true }) }
    }
    case 'preferences': {
      if (typeof body.sidebarShortcut !== 'boolean') {
        throw fail('invalid-preference', 'sidebarShortcut 必须是布尔值。')
      }
      await writePreferences({ sidebarShortcut: body.sidebarShortcut })
      return { state: await buildState(ctx) }
    }
    case 'refresh':
      return { state: await buildState(ctx, { refresh: true }) }
    default:
      throw fail('unknown-action', `未知操作 “${action}”。`)
  }
}

// ===========================================================================
// HTTP
// ===========================================================================

function sendJson(response, status, value) {
  if (response.headersSent || response.writableEnded) return
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.setHeader('x-content-type-options', 'nosniff')
  response.end(JSON.stringify(value))
}

async function readJsonBody(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw fail('body-too-large', '请求体过大。')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  let text = Buffer.concat(chunks).toString('utf8')
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  if (text.trim() === '') return {}
  try {
    const parsed = JSON.parse(text)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw fail('invalid-body', '请求体必须是一个 JSON 对象。')
    }
    return parsed
  } catch (error) {
    if (error.code === 'invalid-body') throw error
    throw fail('invalid-body', `请求体不是合法 JSON：${messageOf(error)}`)
  }
}

const APP_SCHEMES = ['dsh-app:', 'dsh-desktop:']

function schemeOf(value) {
  if (value === '' || value === 'null') return undefined
  try {
    return new URL(value).protocol
  } catch {
    return undefined
  }
}

/** A second, browser-side boundary for writes. */
function sameOrigin(request, writing) {
  const origin = String(request.headers.origin ?? '').trim()
  const site = String(request.headers['sec-fetch-site'] ?? '').toLowerCase()
  if (APP_SCHEMES.includes(schemeOf(origin) ?? '')) return true
  if (APP_SCHEMES.includes(schemeOf(String(request.headers.referer ?? '')) ?? '')) return true
  if (origin === '') {
    const agent = String(request.headers['user-agent'] ?? '')
    const language = String(request.headers['accept-language'] ?? '')
    if (/^Mozilla\/5\.0/.test(agent) && language !== '') return true
    return !writing
  }
  if (site === 'cross-site' || site === 'same-site') return false
  if (origin === 'null') return false
  try {
    return new URL(origin).host.toLowerCase() === String(request.headers.host ?? '').trim().toLowerCase()
  } catch {
    return false
  }
}

/**
 * The request as `connection.admit` reads it: headers, the socket, and an
 * absolute `url`, because the incoming request carries only a path.
 */
function admissionFacts(request) {
  const host = request.headers.host ?? 'localhost'
  const scheme = request.socket?.encrypted === true ? 'https' : 'http'
  let url
  try {
    url = new URL(request.url ?? '/', `${scheme}://${host}`).href
  } catch {
    url = `${scheme}://localhost/`
  }
  return { method: request.method ?? 'GET', headers: request.headers, socket: request.socket, url }
}

/**
 * Bind the host's browser-session authentication to this route.
 *
 * DSH 0.2.3 replaced `connection.authorizeIndex` with `connection.admit`,
 * which answers `{ peer }` or `{ rejection }` after the host's own source and
 * credential checks. The older call stays for hosts that still publish it, so
 * one bundle serves both lines.
 */
function authorized(ctx, request, response, peer) {
  // The host admits the route and hands the handler the admitted Peer as its
  // trailing argument. Reuse that admission: verifying the same request again
  // inside the handler re-runs the login check for no benefit and can refuse
  // an already admitted request.
  if (peer !== undefined) {
    if (peer?.principal?.kind === 'owner') return true
    sendJson(response, 403, { ok: false, error: 'not-owner' })
    return false
  }
  let connection
  try {
    connection = ctx.get('connection')
  } catch {
    connection = undefined
  }
  if (connection === undefined) {
    sendJson(response, 503, { ok: false, error: 'host-auth-unavailable' })
    return false
  }
  if (typeof connection.admit === 'function') {
    let answer
    try {
      answer = connection.admit(admissionFacts(request))
    } catch {
      answer = { rejection: 403 }
    }
    if (typeof answer?.rejection !== 'number') return true
    sendJson(response, answer.rejection, { ok: false, error: 'not-admitted' })
    return false
  }
  if (typeof connection.authorizeIndex === 'function') {
    return connection.authorizeIndex(request, response) !== false
  }
  sendJson(response, 503, { ok: false, error: 'host-auth-unavailable' })
  return false
}

async function handle(ctx, request, response, peer) {
  try {
    if (!authorized(ctx, request, response, peer)) return
    if (request.method === 'GET') {
      sendJson(response, 200, await buildState(ctx))
      return
    }
    if (request.method !== 'POST') {
      sendJson(response, 405, { ok: false, error: 'method-not-allowed' })
      return
    }
    if (!sameOrigin(request, true)) {
      sendJson(response, 403, { ok: false, error: 'not-same-origin' })
      return
    }
    let body
    try {
      body = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, code: error?.code ?? 'invalid-body', error: messageOf(error) })
      return
    }
    const result = await dispatch(ctx, body)
    sendJson(response, 200, { ok: true, ...result })
  } catch (error) {
    const code = typeof error?.code === 'string' ? error.code : 'error'
    sendJson(response, 200, {
      ok: false,
      code,
      error: messageOf(error),
      ...(error?.details !== undefined ? { details: error.details } : {}),
    })
  }
}

export const name = 'dsh-skills-manage'
export const inject = ['webServer']

export function apply(ctx) {
  ctx.effect(
    () => ctx.webServer.register(
      { kind: 'exact', path: ROUTE, handler: (request, response, peer) => handle(ctx, request, response, peer) },
      'dsh-skills-manage: management api',
    ),
    'dsh-skills-manage: management api route',
  )
  // The registry is optional: the disk scan alone still lists the user's
  // skills when a profile composes no provider.
  ctx.inject(['skills'], (scoped) => {
    scoped.effect(
      () => scoped.skills.registerProvider((control) => {
        invalidateCatalog = control.invalidate
        return createStoreProvider()
      }),
      'dsh-skills-manage: store provider',
    )
    scoped.effect(() => () => {
      invalidateCatalog = null
    }, 'dsh-skills-manage: provider lifetime')
  })
  ctx.logger?.info?.('dsh-skills-manage: management api mounted at %s', ROUTE)
}
