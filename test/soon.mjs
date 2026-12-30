// Writes on the page of a website, and looks whether the person's computer hears that a question comes. sites.sh runs it.
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'

const at = 'http://127.0.0.1:' + process.argv[2] + '/api/'
const post = (path, v) => fetch(at + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v) })
const { code, site } = await (await post('link', {})).json(), heard = []
const call = (first, hear) => { const line = new WebSocket(site.replace('http', 'ws')), say = v => line.send(JSON.stringify(v)); line.onopen = () => say({ type: 'hello', protocol: 1, version: '0', ...first }); line.onmessage = e => hear(JSON.parse(e.data), say, line) }
call({ code }, (m, say, line) => {
  if (m.type === 'who') say({ type: 'agree' })
  if (m.type !== 'linked') return
  line.close()
  call({ token: m.token }, (m, say) => { m.type === 'welcome' ? say({ type: 'status', ready: true, paused: false, left: 9, ai: [{ id: 'x', name: 'X', ready: true, can: {} }] }) : heard.push(m) })
})
const until = async f => { for (let i = 0; !await f(); i++) { assert.ok(i < 100, 'the computer does not hear it: ' + JSON.stringify(heard)); await wait(50) } }
await until(async () => (await (await fetch(at + 'me')).json()).status?.ready)
assert.equal((await post('soon', { after: '' })).status, 204)
await until(() => heard.some(m => m.type === 'soon' && m.remember === true && !m.after))
console.log('ok   the computer hears that a question comes')
process.exit(0)
