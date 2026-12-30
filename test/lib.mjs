// A real AnyOwl for the tests, in a folder of its own, with an AI that only pretends. ANYOWL is a clone of AnyOwl's repository.
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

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
  const env = { ...process.env, ANYOWL_HOME: home, ANYOWL_NO_BROWSER: '1', XDG_CONFIG_HOME: join(root, 'settings'), APPDATA: join(root, 'settings'), HOME: process.platform === 'darwin' ? root : process.env.HOME }
  let ai
  return {
    root, exe, env,
    start() {
      ai ??= spawn(standin, ['127.0.0.1:' + port], { stdio: 'ignore', env: { ...process.env, MODELS: 'gemma' } })
      mkdirSync(home, { recursive: true })
      try { readFileSync(join(home, 'state.json')) } catch { writeFileSync(join(home, 'state.json'), JSON.stringify({ ais: { ollama: { address: `http://127.0.0.1:${port}/v1` } }, apps: [], paths: [] })) }
      execFileSync(exe, ['start'], { env, stdio: 'ignore' })
    },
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
        say: (id, yes) => ask('POST', '/ui/links/' + id, { yes, rights: { most: 100 } }),
        apps: async () => (await ask('GET', '/ui/state?rev=-1')).apps,
        cut: id => ask('DELETE', '/ui/apps/' + id),
      }
    },
    end() { try { this.stop() } catch {} ai?.kill() },
  }
}
