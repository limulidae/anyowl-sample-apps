'use strict'
// This page talks only to its own server, like any page. It does not need to know about AnyOwl, except for the button that
// connects it.

const $ = id => document.getElementById(id)
const w = {
  title: 'Chat with the AI you already have',
  why: 'This site has no AI and never asks for a key. AnyOwl on your computer answers with your own AI, and you decide what it may do.',
  refused: 'You said no in AnyOwl. If you change your mind, press the button again.',
  code: 'code',
  same: 'AnyOwl shows the same four characters before you allow it.',
  open: 'Open AnyOwl',
  new: 'New here? AnyOwl is free.',
  new_silent: 'Nothing opened? AnyOwl is not on this computer yet.',
  new_got: 'Open the file that was downloaded. Then come back and press Open AnyOwl.',
  new_phone: 'AnyOwl runs on a computer. Open this page there.',
  get: 'Get AnyOwl',
  nothing: 'Still nothing?',
  command: 'Start AnyOwl, or run this in a terminal:',
  hello: 'Connected to your computer',
  hello_how: 'This page is the app. What you write goes to AnyOwl on your computer, and your own AI answers it.',
  back: 'Connected again',
  off: 'Connection lost',
  off_how: 'This page connects again by itself, as soon as AnyOwl can be reached.',
  wait: 'No AI is ready on your computer',
  paused: 'AnyOwl is paused on your computer',
  paused_short: 'Paused',
  paused_how: 'Go on there, and this page can ask again.',
  wait_how: 'Look at the AnyOwl page on your computer. It says what is missing.',
  busy: 'is answering',
  say: 'Write a message',
  send: 'Send',
  stop: 'Stop',
  lost: 'The connection to this site was lost. Try again.',
}
Object.assign(w, self.words) // A site in more languages puts its own words here, before this file.
let me = null, code = null, no = false, after = '', going = null, off = 0, dropped = false

const api = async (path, body) => {
  const r = await fetch('/api/' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
  if (!r.ok) throw new Error(r.status)
  return r.status === 204 ? null : r.json()
}

function draw() {
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = w[el.dataset.t]
  $('text').placeholder = w.say
  $('send').textContent = going ? w.stop : w.send
  document.querySelector('#link > p').textContent = no ? w.refused : w.why
  if (!me) return
  if (me.app) document.title = $('name').textContent = me.app
  const s = me.status, first = s && s.ai.find(a => a.ready)
  $('link').hidden = me.linked && !gone()
  $('ask').hidden = $('talk').hidden = !me.linked
  const how = !me.linked ? '' : s && s.ready ? dropped ? 'on back' : 'on' : s && s.paused ? 'paused' : 'lost'
  $('who').className = how + (going && s ? ' busy' : '')
  $('who').hidden = !me.linked
  $('ai').textContent = first ? first.name : 'AI'
  $('how').textContent = !me.linked ? '' : s && s.ready ? going ? `${first.name} ${w.busy}` : dropped ? w.back : '' : s ? s.paused ? w.paused_short : w.wait : w.off
  if (code) {
    $('check').textContent = code.code.slice(0, 4).toUpperCase()
    $('open').href = code.open
    $('command').textContent = `anyowl link ${code.site} ${code.code}`
  }
  if (me.linked && !$('talk').querySelector('.mine')) hello(s && s.ready ? 'hello' : s ? s.paused ? 'paused' : 'wait' : 'off')
}

// hello is the moment the computer is there, and what is wrong while it is not.
function hello(how) {
  if (document.querySelector('.hello')?.dataset.how === how) return
  document.querySelector('.hello')?.remove()
  const el = add('hello', '')
  el.dataset.how = how
  el.innerHTML = `<span class="seal"><svg viewBox="0 0 24 24"><path d="${how === 'hello' ? 'M5 12.5l4.5 4.5L19 7.5' : how === 'paused' ? 'M9 6v12M15 6v12' : 'M12 6v7M12 17.5v.1'}"/></svg></span><h1></h1><p></p>`
  el.querySelector('h1').textContent = w[how]
  el.querySelector('p').textContent = w[how + '_how']
}

// After 30 seconds without the computer, the page offers to connect another one.
const gone = () => off && Date.now() - off > 30e3

const add = (kind, text) => {
  const el = document.createElement('div')
  el.className = kind
  el.textContent = text
  $('talk').append(el)
  $('talk').scrollTop = 1e9
  return el
}

async function ask(text) {
  document.querySelector('.hello')?.remove()
  add('mine', text)
  await answer(text, add('answer wait', ''))
  going = null
  draw()
  $('text').focus()
}

async function answer(text, el) {
  const words = el.appendChild(document.createTextNode(''))
  const id = going = crypto.randomUUID()
  draw()
  let last
  try {
    const r = await fetch('/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, text, after }) })
    let rest = ''
    for (const from = r.body.pipeThrough(new TextDecoderStream()).getReader(); ;) {
      const { value, done } = await from.read()
      if (done) break
      const lines = (rest + value).split('\n')
      rest = lines.pop()
      for (const line of lines) {
        const e = last = JSON.parse(line)
        const low = $('talk').scrollHeight - $('talk').scrollTop - $('talk').clientHeight < 80
        if (e.type === 'text') words.data += e.text
        if (e.type === 'done') {
          words.data = e.text
          after = e.conversation || after
          el.append(Object.assign(document.createElement('small'), { textContent: [e.name, e.modelName || e.model].filter(Boolean).join(' · ') }))
        }
        if (low) $('talk').scrollTop = 1e9
      }
    }
  } catch { last = null }
  // AnyOwl has forgotten the conversation, after 60 days for example: the question begins a new one.
  if (last?.code === 'not_found' && after) { after = ''; return answer(text, el) }
  el.classList.remove('wait')
  if (!last || last.type === 'error') {
    if (!last || last.code !== 'stopped') el.classList.add('bad')
    el.append(Object.assign(document.createElement(words.data ? 'small' : 'span'), { textContent: last ? [last.message, last.fix].filter(Boolean).join(' ') : w.lost }))
  }
}

$('ask').onsubmit = e => {
  e.preventDefault()
  if (going) return api('stop', { id: going })
  const text = $('text').value.trim()
  if (!text) return
  $('text').value = ''
  said = 0
  ask(text)
}
// While the user writes, the AI's program is opened on their computer. The answer then begins sooner.
let said = 0
$('text').oninput = () => {
  if (going || !me || !me.status || !me.status.ready || Date.now() - said < 5000) return
  said = Date.now()
  api('soon', { after }).catch(() => {}) // A server that does not know this is no harm.
}
$('text').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!going) $('ask').requestSubmit() } }

async function follow() {
  for (;;) {
    try {
      const was = me && me.linked, there = me && me.status
      me = await api('me')
      off = me.linked && !me.status ? off || Date.now() : 0
      if (me.refused) { no = true; code = null } // A code is good for one question only.
      if (me.linked && !gone()) no = false
      if ((!me.linked || gone()) && (!code || Date.now() - code.at > 9 * 60e3)) code = { ...await api('link', {}), at: Date.now() }
      if (me.linked && !gone()) code = null
      if (me.linked && was === false) { after = ''; $('talk').replaceChildren() } // A new link knows nothing of what was said before.
      if (was && !there && me.status && $('talk').children.length > 1) { dropped = true; setTimeout(() => { dropped = false; draw() }, 4000) }
      draw()
      if (me.linked && was === false) $('text').focus()
    } catch { /* The server does not answer at the moment. */ }
    await new Promise(r => setTimeout(r, me && me.status && me.status.ready ? 2000 : 700))
  }
}

// Whoever does not have AnyOwl yet gets the file for their computer here. This page waits, and goes on where it was. In a page that is
// built with packages, this is getAnyOwl from anyowl/get.
const at = 'https://github.com/limulidae/AnyOwl', agent = navigator.userAgent, mac = /Macintosh/.test(agent)
const phone = /Android|iPhone|iPad|Mobile/i.test(agent) || mac && navigator.maxTouchPoints > 1
$('get').href = /Windows/.test(agent) ? at + '/releases/latest/download/AnyOwl-x64.msi' : mac ? at + '/releases/latest/download/AnyOwl-Mac.zip' : at + '/blob/main/INSTALL.md#linux'
const tell = (which, kind) => { document.querySelector('#new p').dataset.t = which; $('new').className = kind; draw() }
if (phone) { tell('new_phone', 'phone'); $('open').hidden = true }
$('get').onclick = () => tell('new_got', 'got')
// A browser does not say whether AnyOwl opened. But when it does, or when the browser asks about it, this page loses the focus.
$('open').onclick = () => { no = false; draw(); setTimeout(() => { if (document.hasFocus()) tell('new_silent', 'silent') }, 2500) }

draw()
follow()
