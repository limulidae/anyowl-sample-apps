// The minimum a site needs, with only a WebSocket library: 17 lines. Run: npm install ws && node server.js
// It loses all its data when it ends, and it loses an answer if the connection is lost. The protocol explains how to do both correctly:
// https://github.com/limulidae/AnyOwl/blob/main/spec/README.md
import { randomBytes } from 'node:crypto'
import { WebSocketServer } from 'ws'

const codes = new Map(), tokens = new Map(), lines = new Map(), answers = new Map()

new WebSocketServer({ port: 3000, path: '/owl' }).on('connection', line => {
  let account
  const say = m => line.send(JSON.stringify(m))
  line.on('message', data => {
    const m = JSON.parse(data)
    if (m.code) say((account = codes.get(m.code)) && codes.delete(m.code) ? { type: 'who', app: 'My site', account } : { type: 'refused' })
    else if (m.type === 'agree') { const token = randomBytes(32).toString('hex'); tokens.set(token, account); say({ type: 'linked', token }) }
    else if (m.type === 'hello') { account = tokens.get(m.token); say({ type: account ? 'welcome' : 'refused' }); if (account) lines.set(account, say) }
    else if (m.type === 'text') answers.get(m.id)?.(m.text)
  })
})

export const ask = (account, text, words) => { const id = randomBytes(9).toString('hex'); answers.set(id, words); lines.get(account)({ type: 'ask', id, text }) }

// Try it: run the command that this prints. The site asks its question when your computer is connected.
const code = randomBytes(5).toString('hex').toUpperCase()
codes.set(code, 'mei@example.com')
console.log(`anyowl link http://localhost:3000/owl ${code}`)
const wait = setInterval(() => { if (lines.size) { clearInterval(wait); ask('mei@example.com', process.argv[2] || 'Say hello', words => process.stdout.write(words)) } }, 200)
