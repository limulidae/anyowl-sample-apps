// What the tests share. owl() is a real AnyOwl, in a folder of its own, with an AI that only pretends. ANYOWL is a clone of AnyOwl's repository.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

export const wait = ms => new Promise(r => setTimeout(r, ms))
export async function until(what, f, seconds = 20) {
  for (const end = Date.now() + seconds * 1000; ; await wait(100)) {
    const got = await f()
    if (got) return got
    if (Date.now() > end) throw new Error('waited too long: ' + what)
  }
}

export function owl() {
  const root = mkdtempSync(join(tmpdir(), 'samples-')), home = join(root, 'owl'), port = 9300 + process.pid % 500
  const exe = join(root, 'anyowl.exe'), standin = join(root, 'standin.exe'), from = resolve(process.env.ANYOWL ?? '../AnyOwl')
  execFileSync('go', ['build', '-o', exe, '.'], { cwd: from, stdio: 'inherit' })
  execFileSync('go', ['build', '-o', standin, './test/standin'], { cwd: from, stdio: 'inherit' })
  const programs = join(root, 'programs'), started = join(root, 'started.txt')
  const env = { ...process.env, PATH: programs + (process.platform === 'win32' ? ';' : ':') + process.env.PATH, ANYOWL_HOME: home, ANYOWL_NO_BROWSER: '1', XDG_CONFIG_HOME: join(root, 'settings'), APPDATA: join(root, 'settings'), HOME: process.platform === 'darwin' ? root : process.env.HOME }
  let ai
  return {
    root, exe, env,
    start() {
      ai ??= spawn(standin, ['127.0.0.1:' + port], { stdio: 'ignore', env: { ...process.env, MODELS: 'gemma' } })
      mkdirSync(home, { recursive: true })
      try { readFileSync(join(home, 'state.json')) } catch { writeFileSync(join(home, 'state.json'), JSON.stringify({ ais: { ollama: { address: `http://127.0.0.1:${port}/v1` } }, apps: [], paths: [] })) }
      execFileSync(exe, ['start'], { env, stdio: 'ignore' })
    },
    // A program that plays Claude Code, from AnyOwl's own tests, for an AI that can search and has models. asked() is how it was started last.
    claude() {
      mkdirSync(programs, { recursive: true })
      appendFileSync(started, '')
      writeFileSync(join(programs, 'claude'), `#!/usr/bin/env node
import { appendFileSync } from 'node:fs'
if (process.argv.includes('-p') && !process.argv.includes('/usage')) appendFileSync(${JSON.stringify(started)}, JSON.stringify(process.argv.slice(2)) + '\\n')
await import(${JSON.stringify(pathToFileURL(join(from, 'test/pretend/claude')).href)})
`, { mode: 0o755 })
    },
    asked: () => readFileSync(started, 'utf8').trim().split('\n').at(-1),
    stop() { execFileSync(exe, ['stop'], { env, stdio: 'ignore' }) },
    page: () => execFileSync(exe, ['page'], { env, encoding: 'utf8' }).split('\n')[0].trim(),
    // What the person does in AnyOwl, without its page.
    async person() {
      const base = 'http://127.0.0.1:' + JSON.parse(readFileSync(join(home, 'daemon.json'))).port, ticket = /ticket=([^&\s]+)/.exec(this.page())[1]
      const { key } = await (await fetch(base + '/ui/enter', { method: 'POST', body: JSON.stringify({ ticket }) })).json()
      const ask = async (method, path, body) => {
        const r = await fetch(base + path, { method, headers: { 'X-Page-Key': key, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
        return r.status === 204 ? null : r.json()
      }
      return {
        asked: () => until('a request to connect', async () => (await ask('GET', '/ui/state?rev=-1')).links[0]),
        say: (id, yes, more) => ask('POST', '/ui/links/' + id, { yes, rights: { most: 100, ...more } }),
        look: () => ask('POST', '/ui/look'),
        may: (id, rights) => ask('PATCH', '/ui/apps/' + id, { rights: { most: 100, ...rights } }),
        apps: async () => (await ask('GET', '/ui/state?rev=-1')).apps,
        wasAsked: async words => JSON.stringify(await ask('GET', '/ui/log')).includes(words),
        cut: id => ask('DELETE', '/ui/apps/' + id),
      }
    },
    end() { try { this.stop() } catch {} ai?.kill() },
  }
}

// meet starts an app and its page in a real browser, as a person would, and does the rest of the test in there. Pictures go to pictures/.
export async function meet(program, o, test) {
  program = resolve(program)
  const env = { ...o.env, APP_NO_BROWSER: '1', APP_ALONE: '1' }, wrong = [], all = []
  mkdirSync('pictures', { recursive: true })
  const start = async () => {
    const p = spawn(program, { env }), one = { p, said: '', ended: false }
    all.push(p)
    p.stdout.setEncoding('utf8').on('data', s => { one.said += s })
    p.stderr.pipe(process.stderr)
    p.on('exit', () => { one.ended = true })
    one.at = await until('the address of the page', () => /http:\S+/.exec(one.said)?.[0])
    return one
  }
  const deadline = setTimeout(() => { console.log('NOT  it takes too long'); process.exit(1) }, 150_000)
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
  try {
    const context = await browser.newContext({ viewport: { width: 1000, height: 720 }, reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] })
    context.setDefaultTimeout(15_000)
    const page = await context.newPage()
    page.on('pageerror', e => wrong.push(e.message))
    const title = async (words, p = page) => { await p.getByRole('heading', { name: words, exact: true }).waitFor(); console.log('ok   ' + words) }
    const shot = async (name, p = page) => {
      for (const [kind, size, colorScheme] of [['', [1000, 720], 'light'], ['-dark', [1000, 720], 'dark'], ['-phone', [390, 780], 'light']]) {
        await p.setViewportSize({ width: size[0], height: size[1] })
        await p.emulateMedia({ colorScheme })
        await wait(150)
        const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
        if (wide > 0) wrong.push(`${name}${kind} is ${wide} too wide`)
        await p.screenshot({ path: `pictures/${name}${kind}.jpg`, type: 'jpeg', quality: 80 })
      }
      await p.setViewportSize({ width: 1000, height: 720 })
      await p.emulateMedia({ colorScheme: 'light' })
    }
    const button = name => page.getByRole('button', { name, exact: true }).click()
    await test({ context, page, title, shot, button, start, again: () => spawnSync(program, { env, encoding: 'utf8', timeout: 10_000 }).stdout })
  } catch (e) {
    wrong.push(e.stack)
    for (const c of browser.contexts()) for (const [i, p] of c.pages().entries()) await p.screenshot({ path: `pictures/wrong-${i}.jpg`, type: 'jpeg' }).catch(() => {})
  }
  for (const p of all) p.kill()
  await browser.close()
  o.end()
  clearTimeout(deadline)
  for (const w of wrong) console.log('NOT  ' + w)
  process.exit(wrong.length ? 1 : 0)
}
