// A complete chat site. The answers come from the AI that each user already has. Run: npm install && npm start
//
// Your own site needs these parts: owlSite(), the line with 'upgrade', and the four /api calls. Here every user is the same
// person. Replace `me` with your own sign-in.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { owlSite } from 'anyowl/site'

const port = process.env.PORT || 7789
const app = process.env.NAME || 'Small talk'
const owl = owlSite({
  app,
  about: 'A small chat, to show how it is done.',
  url: process.env.OWL_URL || `http://127.0.0.1:${port}/owl`, // On a public site: https://your.site/owl
})
const me = () => 'you@demo'
const going = new Map()
const how = ({ after }) => ({ system: 'You are a friendly partner in a small chat. Answer briefly.', ...(after ? { after } : { remember: true }) })

const api = {
  async 'GET /api/me'(req, res) {
    const s = await owl.status(me(req))
    json(res, { app, linked: s.linked, refused: s.refused, status: s.on ? s : null })
  },
  async 'POST /api/link'(req, res) {
    const { code, site, open } = await owl.link(me(req))
    json(res, { code, site, open })
  },
  async 'POST /api/soon'(req, res) { // The user began to write.
    owl.ai(me(req)).soon?.(how(await body(req)))
    res.writeHead(204).end()
  },
  async 'POST /api/ask'(req, res) {
    const { id, text, after } = await body(req)
    const answer = owl.ai(me(req)).ask(text, { id, ...how({ after }) })
    going.set(id, answer)
    res.on('close', () => { if (going.has(id)) answer.stop() }) // The user closed the page.
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
    try {
      for await (const event of answer.events()) res.write(JSON.stringify(event) + '\n')
    } catch (e) {
      res.write(JSON.stringify({ type: 'error', code: e.code, message: e.message, fix: e.fix }) + '\n')
    }
    going.delete(id)
    res.end()
  },
  async 'POST /api/stop'(req, res) {
    await going.get((await body(req)).id)?.stop()
    res.writeHead(204).end()
  },
}

const json = (res, v) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(v))
const body = async req => { let s = ''; for await (const part of req) if ((s += part).length > 1e6) throw new Error('too long'); return JSON.parse(s) }
const kinds = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' }

const server = createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://x')
    if (req.method === 'POST' && !['same-origin', undefined].includes(req.headers['sec-fetch-site'])) return res.writeHead(403).end()
    if (api[`${req.method} ${pathname}`]) return await api[`${req.method} ${pathname}`](req, res)
    const file = pathname === '/' ? '/index.html' : pathname
    if (!/^\/[\w-]+\.\w+$/.test(file)) return res.writeHead(404).end()
    const bytes = await readFile(new URL('../page' + file, import.meta.url))
    res.writeHead(200, { 'Content-Type': kinds[extname(file)] + '; charset=utf-8' }).end(bytes)
  } catch (e) {
    if (!res.headersSent) res.writeHead(e.code === 'ENOENT' ? 404 : 400)
    res.end()
  }
})
server.on('upgrade', (req, socket, head) => owl.upgrade(req, socket, head) || socket.destroy())
server.listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}`))
