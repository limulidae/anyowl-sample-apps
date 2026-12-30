// Says no to a website, as a person in AnyOwl may, and looks whether its page can know. sites.sh runs it.
import { setTimeout as wait } from 'node:timers/promises'

const at = 'http://127.0.0.1:' + process.argv[2] + '/api/', ask = (path, more) => fetch(at + path, more).then(r => r.json())
const { code, site } = await ask('link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
const line = new WebSocket(site.replace('http', 'ws')), say = v => line.send(JSON.stringify(v))
line.onopen = () => say({ type: 'hello', protocol: 1, version: '0', code })
line.onmessage = e => { if (JSON.parse(e.data).type === 'who') { say({ type: 'no' }); line.close() } }
const until = async (words, f) => {
  for (let i = 0; !f(await ask('me')); i++) {
    if (i > 50) { console.log('NOT  ' + words); process.exit(1) }
    await wait(50)
  }
  console.log('ok   ' + words)
}
await until('the page knows that the person said no', me => me.refused === true && !me.linked)
await ask('link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
await until('a new code forgets the no', me => !me.refused)
process.exit(0)
