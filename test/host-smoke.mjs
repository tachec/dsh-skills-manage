/**
 * Host smoke test for dsh-skills-manage.
 *
 * Exercises the real module against the real skill roots on this machine via a
 * minimal fake ctx: a webServer recorder, a failing-auth connection (so the
 * handler path is checked without a browser), and a skills stub that returns
 * nothing (proving the disk scan alone finds the installed skills).
 *
 * Run with:  node test/host-smoke.mjs
 */

import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Point the plugin at a scratch Harness home so the test never writes into the
 * real profile. `dshHome()` reads this at call time.
 */
const fakeHome = await mkdtemp(join(tmpdir(), 'skills-manage-home-'))
process.env.DSH_HOME = fakeHome

const plugin = await import(new URL('../index.js', import.meta.url).href)

let failures = 0
const check = (label, fn) => {
  try {
    fn()
    console.log(`  ok   ${label}`)
  } catch (error) {
    failures += 1
    console.log(`  FAIL ${label}: ${error.message}`)
  }
}

// --- a fake host -----------------------------------------------------------

let route = null
const state = { registered: [] }

const fakeSkills = {
  registerProvider(create) {
    const control = { signal: new AbortController().signal, invalidate: () => { state.registered.push('invalidate') } }
    state.provider = create(control)
    return () => { state.provider = null }
  },
  async snapshot() {
    return { skills: [], complete: true }
  },
  async get() {
    return undefined
  },
}

/** The host request gate: `admit` on 0.2.3+, `authorizeIndex` before it. */
const connection = {
  admit: () => ({ peer: { principal: { kind: 'owner' } } }),
}

const ctx = {
  get(name) {
    if (name === 'skills') return fakeSkills
    if (name === 'workingDirectory') return { defaultDirectory: process.cwd() }
    if (name === 'connection') return connection
    throw new Error(`no service ${name}`)
  },
  webServer: {
    register(definition) {
      route = definition
      return () => { route = null }
    },
  },
  skills: fakeSkills,
  inject(names, callback) {
    // The real Cordis ctx.inject runs the callback on a scoped context.
    callback({ skills: fakeSkills, effect: this.effect })
    return () => {}
  },
  effect(fn) {
    const disposer = fn()
    return () => { if (typeof disposer === 'function') disposer() }
  },
  logger: { info() {} },
}

plugin.apply(ctx)

console.log('host smoke test')
console.log(`  name=${plugin.name} inject=${JSON.stringify(plugin.inject)}`)

check('name is exported', () => assert.equal(plugin.name, 'dsh-skills-manage'))
check('inject declares webServer', () => assert.deepEqual(plugin.inject, ['webServer']))
check('api route registered on an exact path', () => {
  assert.ok(route !== null, 'no route registered')
  assert.equal(route.kind, 'exact')
  assert.equal(route.path, '/dsh-skills-manage/api')
})
check('store provider registered on ctx.skills', () => assert.ok(state.provider !== null))

// --- drive the handler over a fake HTTP pair -------------------------------

// Seed one skill in the scratch user root so discovery is deterministic.
const seedRoot = join(fakeHome, 'skills', 'seed-skill')
await mkdirp(seedRoot)
await writeFileUtf8(join(seedRoot, 'SKILL.md'), [
  '---',
  'name: seed-skill',
  'description: A seeded skill for the smoke test.',
  '---',
  '',
  '# Seed',
  '',
  'Body text.',
  '',
].join('\n'))

/** mkdir -p, avoiding a noisy import list. */
async function mkdirp(directory) {
  const { mkdir } = await import('node:fs/promises')
  await mkdir(directory, { recursive: true })
}

async function writeFileUtf8(file, text) {
  const { writeFile } = await import('node:fs/promises')
  await writeFile(file, text, 'utf8')
}

function fakeRequest({ method = 'GET', body, headers = {} } = {}) {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body), 'utf8')]
  return {
    method,
    headers: { origin: 'http://127.0.0.1:14814', host: '127.0.0.1:14814', ...headers },
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk
    },
  }
}

function fakeResponse() {
  const res = {
    statusCode: 0,
    headers: {},
    body: '',
    headersSent: false,
    writableEnded: false,
    setHeader(key, value) { res.headers[key.toLowerCase()] = value },
    end(body) { res.body = body; res.writableEnded = true },
    result() {
      let json = {}
      try { json = JSON.parse(res.body || '{}') } catch { json = { parseError: res.body } }
      return { status: res.statusCode, headers: res.headers, json }
    },
  }
  return res
}

const call = async (payload) => {
  const response = fakeResponse()
  await route.handler(fakeRequest(payload === undefined ? {} : { method: 'POST', body: payload }), response)
  return response.result()
}

// --- the host request gate ------------------------------------------------

{
  // A 0.2.3+ host refuses with `{ rejection }` after its own source and
  // credential checks; the bundle answers with that status.
  connection.admit = () => ({ rejection: 403 })
  const response = fakeResponse()
  await route.handler(fakeRequest(), response)
  const refused = response.result()
  check('a refused admission owns the response', () => {
    assert.equal(refused.status, 403)
    assert.equal(refused.json.error, 'not-admitted')
  })

  // A host that still publishes `authorizeIndex` keeps working.
  delete connection.admit
  connection.authorizeIndex = (request, res) => {
    res.statusCode = 401
    res.setHeader('content-type', 'text/plain')
    res.end('denied')
    return false
  }
  const legacy = fakeResponse()
  await route.handler(fakeRequest(), legacy)
  check('a legacy auth refusal still owns the response', () => {
    assert.equal(legacy.statusCode, 401)
    assert.equal(legacy.body, 'denied')
  })

  delete connection.authorizeIndex
  connection.admit = () => ({ peer: { principal: { kind: 'owner' } } })
}

// --- the admitted Peer the host hands the handler --------------------------

{
  // A 0.3.0 host admits the route and passes the Peer as the handler's
  // trailing argument; the handler reuses it instead of admitting again.
  connection.admit = () => ({ rejection: 401 })
  const owner = fakeResponse()
  await route.handler(fakeRequest(), owner, { principal: { kind: 'owner' } })
  const ownerResult = owner.result()
  check('an owner Peer skips in-handler admission', () => {
    assert.equal(ownerResult.status, 200)
    assert.equal(ownerResult.json.ok, true)
  })
  const other = fakeResponse()
  await route.handler(fakeRequest(), other, { principal: { kind: 'guest' } })
  const otherResult = other.result()
  check('a non-owner Peer is refused', () => {
    assert.equal(otherResult.status, 403)
    assert.equal(otherResult.json.error, 'not-owner')
  })
  connection.admit = () => ({ peer: { principal: { kind: 'owner' } } })
}

// --- assertions ------------------------------------------------------------

const snapshot = await call()
check('GET returns ok with an inventory', () => {
  assert.equal(snapshot.status, 200)
  assert.equal(snapshot.json.ok, true)
  assert.ok(Array.isArray(snapshot.json.skills), 'skills must be an array')
  assert.ok(Array.isArray(snapshot.json.roots), 'roots must be an array')
})

const names = snapshot.json.skills.map((skill) => skill.name)
console.log(`  discovered: ${names.join(', ') || '(none)'}`)
check('disk scan finds the seeded user skill without the registry', () => {
  assert.ok(names.includes('seed-skill'), 'expected the seeded skill from the user root')
})
check('a discovered skill carries source, path, and enablement', () => {
  const skill = snapshot.json.skills.find((item) => item.name === 'seed-skill')
  assert.equal(skill.source, 'user-dsh')
  assert.equal(skill.enabled, true)
  assert.ok(skill.path.endsWith('SKILL.md'))
  assert.equal(skill.editable, true)
})
check('preferences default the sidebar shortcut to on', () => {
  assert.equal(snapshot.json.preferences.sidebarShortcut, true)
})
check('store directory defaults to the user skill root', () => {
  assert.equal(snapshot.json.storeDir, snapshot.json.defaultStoreDir)
})

// --- a scratch store, so nothing real is modified --------------------------

const scratch = await mkdtemp(join(tmpdir(), 'skills-manage-'))
try {
  const storeResult = await call({ action: 'store-dir', storeDir: scratch })
  check('store-dir accepts an absolute writable directory', () => {
    assert.equal(storeResult.json.ok, true, storeResult.json.error)
    assert.equal(join(storeResult.json.storeDir), join(scratch))
  })

  const created = await call({
    action: 'create',
    name: 'smoke-fixture',
    description: 'A fixture skill created by the smoke test.',
    whenToUse: 'when running the smoke test',
    instructions: '## Steps\n\n1. Do nothing.',
  })
  check('create writes a SKILL.md bundle', () => {
    assert.equal(created.json.ok, true, created.json.error)
    assert.ok(existsSync(join(scratch, 'smoke-fixture', 'SKILL.md')))
  })

  const file = join(scratch, 'smoke-fixture', 'SKILL.md')
  const text = await readFile(file, 'utf8')
  check('created file has valid frontmatter', () => {
    assert.match(text, /^---/)
    assert.match(text, /^name: smoke-fixture$/m)
    assert.match(text, /description:/)
    assert.match(text, /whenToUse:/)
  })

  const listed = (await call()).json.skills.find((item) => item.name === 'smoke-fixture')
  check('the created skill appears in the inventory', () => {
    assert.ok(listed !== undefined, 'fixture not listed')
    assert.equal(listed.source, 'custom')
    assert.equal(listed.enabled, true)
    assert.equal(listed.managed, true)
  })

  const disabled = await call({ action: 'toggle', name: 'smoke-fixture', enabled: false })
  check('disable writes the invocation refusal keys', () => {
    assert.equal(disabled.json.ok, true, disabled.json.error)
  })
  const disabledText = await readFile(file, 'utf8')
  check('disabled file carries both keys', () => {
    assert.match(disabledText, /^disable-model-invocation: true$/m)
    assert.match(disabledText, /^user-invocable: false$/m)
  })
  const afterDisable = (await call()).json.skills.find((item) => item.name === 'smoke-fixture')
  check('the inventory reports the skill as disabled', () => {
    assert.equal(afterDisable.enabled, false)
    assert.equal(afterDisable.modelInvocable, false)
  })

  const enabled = await call({ action: 'toggle', name: 'smoke-fixture', enabled: true })
  check('enable removes the refusal keys', () => {
    assert.equal(enabled.json.ok, true, enabled.json.error)
  })
  const enabledText = await readFile(file, 'utf8')
  check('enabled file no longer carries the keys', () => {
    assert.doesNotMatch(enabledText, /disable-model-invocation/)
    assert.doesNotMatch(enabledText, /user-invocable/)
  })
  const afterEnable = (await call()).json.skills.find((item) => item.name === 'smoke-fixture')
  check('the inventory reports the skill as enabled again', () => assert.equal(afterEnable.enabled, true))
  check('the body survives both toggles', () => assert.match(enabledText, /1\. Do nothing\./))

  const updated = await call({
    action: 'update',
    name: 'smoke-fixture',
    description: 'An updated fixture description.',
    instructions: '## Steps\n\n1. Do the updated thing.',
  })
  check('update rewrites description and body', () => {
    assert.equal(updated.json.ok, true, updated.json.error)
  })
  const updatedText = await readFile(file, 'utf8')
  check('updated file reflects the new text', () => {
    assert.match(updatedText, /An updated fixture description\./)
    assert.match(updatedText, /Do the updated thing\./)
    assert.match(updatedText, /^name: smoke-fixture$/m)
  })

  const detail = await call({ action: 'read', name: 'smoke-fixture' })
  check('read returns the document for the detail pane', () => {
    assert.equal(detail.json.ok, true, detail.json.error)
    assert.equal(detail.json.skill.name, 'smoke-fixture')
    assert.match(detail.json.skill.content, /Do the updated thing\./)
  })

  const imported = await call({
    action: 'import',
    files: [
      {
        path: 'SKILL.md',
        encoding: Buffer.from('---\nname: imported-fixture\ndescription: Imported by the smoke test.\n---\n\n# Imported\n').toString('base64'),
      },
      { path: 'scripts/helper.txt', encoding: Buffer.from('helper resource\n').toString('base64') },
      { path: 'assets/data.bin', encoding: Buffer.from([0, 1, 2, 255]).toString('base64') },
    ],
  })
  check('import accepts a complete directory', () => {
    assert.equal(imported.json.ok, true, imported.json.error)
    assert.equal(imported.json.created.files, 3)
    assert.ok(existsSync(join(scratch, 'imported-fixture', 'SKILL.md')))
    assert.ok(existsSync(join(scratch, 'imported-fixture', 'scripts', 'helper.txt')))
    assert.ok(existsSync(join(scratch, 'imported-fixture', 'assets', 'data.bin')))
  })
  const binaryBytes = await readFile(join(scratch, 'imported-fixture', 'assets', 'data.bin'))
  check('import preserves binary resource bytes', () => assert.deepEqual([...binaryBytes], [0, 1, 2, 255]))
  const badImport = await call({
    action: 'import',
    files: [{ path: 'SKILL.md', encoding: Buffer.from('no frontmatter here').toString('base64') }],
  })
  check('import rejects a document without frontmatter', () => {
    assert.equal(badImport.json.ok, false)
    assert.equal(badImport.json.code, 'missing-frontmatter')
  })
  const traversal = await call({
    action: 'import',
    files: [
      { path: 'SKILL.md', encoding: Buffer.from('---\nname: traversal-fixture\ndescription: test\n---\n').toString('base64') },
      { path: '../escape.txt', encoding: Buffer.from('escape').toString('base64') },
    ],
  })
  check('import rejects parent-directory traversal before writing', () => {
    assert.equal(traversal.json.ok, false)
    assert.equal(traversal.json.code, 'invalid-file-path')
    assert.equal(existsSync(join(scratch, 'traversal-fixture')), false)
  })
  const missingSkill = await call({
    action: 'import',
    files: [{ path: 'notes/readme.md', encoding: Buffer.from('no skill').toString('base64') }],
  })
  check('import requires SKILL.md at the directory root', () => {
    assert.equal(missingSkill.json.ok, false)
    assert.equal(missingSkill.json.code, 'missing-skill-file')
  })
  const windowsReserved = await call({
    action: 'import',
    files: [
      { path: 'SKILL.md', encoding: Buffer.from('---\nname: reserved-fixture\ndescription: test\n---\n').toString('base64') },
      { path: 'scripts/CON.txt', encoding: Buffer.from('reserved').toString('base64') },
    ],
  })
  check('import rejects Windows reserved file names before writing', () => {
    assert.equal(windowsReserved.json.ok, false)
    assert.equal(windowsReserved.json.code, 'invalid-file-path')
    assert.equal(existsSync(join(scratch, 'reserved-fixture')), false)
  })
  const caseConflict = await call({
    action: 'import',
    files: [
      { path: 'SKILL.md', encoding: Buffer.from('---\nname: conflict-fixture\ndescription: test\n---\n').toString('base64') },
      { path: 'scripts/A.txt', encoding: Buffer.from('a').toString('base64') },
      { path: 'scripts/a.TXT', encoding: Buffer.from('b').toString('base64') },
    ],
  })
  check('import rejects case-insensitive duplicate paths', () => {
    assert.equal(caseConflict.json.ok, false)
    assert.equal(caseConflict.json.code, 'duplicate-file')
    assert.equal(existsSync(join(scratch, 'conflict-fixture')), false)
  })

  const duplicate = await call({
    action: 'create',
    name: 'smoke-fixture',
    description: 'duplicate',
  })
  check('create refuses a duplicate name', () => {
    assert.equal(duplicate.json.ok, false)
    assert.equal(duplicate.json.code, 'skill-exists')
  })

  const badName = await call({ action: 'create', name: 'Bad Name', description: 'x' })
  check('create refuses an invalid name', () => {
    assert.equal(badName.json.ok, false)
    assert.equal(badName.json.code, 'invalid-name')
  })

  const noDesc = await call({ action: 'create', name: 'no-desc', description: '   ' })
  check('create refuses an empty description', () => {
    assert.equal(noDesc.json.ok, false)
    assert.equal(noDesc.json.code, 'missing-description')
  })

  const relativeStore = await call({ action: 'store-dir', storeDir: 'relative/path' })
  check('store-dir refuses a relative path', () => {
    assert.equal(relativeStore.json.ok, false)
    assert.equal(relativeStore.json.code, 'invalid-store-dir')
  })

  const removed = await call({ action: 'remove', name: 'smoke-fixture' })
  check('remove deletes the bundle directory', () => {
    assert.equal(removed.json.ok, true, removed.json.error)
    assert.equal(existsSync(join(scratch, 'smoke-fixture')), false)
  })
  const removedImport = await call({ action: 'remove', name: 'imported-fixture' })
  check('remove deletes the imported bundle too', () => {
    assert.equal(removedImport.json.ok, true, removedImport.json.error)
    assert.equal(existsSync(join(scratch, 'imported-fixture')), false)
  })

  const missing = await call({ action: 'remove', name: 'not-a-real-skill' })
  check('remove refuses an unknown skill', () => {
    assert.equal(missing.json.ok, false)
    assert.equal(missing.json.code, 'skill-missing')
  })

  const unknown = await call({ action: 'nonsense' })
  check('unknown actions are refused', () => {
    assert.equal(unknown.json.ok, false)
    assert.equal(unknown.json.code, 'unknown-action')
  })

  const badPref = await call({ action: 'preferences', sidebarShortcut: 'yes' })
  check('preferences refuses a non-boolean', () => {
    assert.equal(badPref.json.ok, false)
    assert.equal(badPref.json.code, 'invalid-preference')
  })

  const offPref = await call({ action: 'preferences', sidebarShortcut: false })
  check('preferences persists a boolean switch', () => {
    assert.equal(offPref.json.ok, true, offPref.json.error)
    assert.equal(offPref.json.state.preferences.sidebarShortcut, false)
  })

  // The provider must serve the store, and its candidates must round-trip.
  await call({ action: 'create', name: 'provider-fixture', description: 'Served by the store provider.' })
  const candidates = await state.provider.list({})
  check('store provider lists the store skills', () => {
    const found = candidates.candidates.find((item) => item.name === 'provider-fixture')
    assert.ok(found !== undefined, 'provider did not list the fixture')
    assert.equal(found.provider, 'skills-manage')
    assert.equal(found.invocation.modelInvocable, true)
  })
  const loaded = await state.provider.get(candidates.candidates.find((item) => item.name === 'provider-fixture'))
  check('store provider loads the skill body', () => {
    assert.equal(loaded.name, 'provider-fixture')
    assert.match(loaded.content, /provider-fixture/)
  })
  await call({ action: 'remove', name: 'provider-fixture' })
} finally {
  await rm(scratch, { recursive: true, force: true })
}

// Restore nothing real: DSH_HOME pointed at the scratch home.
await rm(fakeHome, { recursive: true, force: true })

console.log(failures === 0 ? '\nall checks passed' : `\n${failures} check(s) failed`)
process.exit(failures === 0 ? 0 : 1)
