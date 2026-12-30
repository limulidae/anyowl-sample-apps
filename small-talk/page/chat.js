'use strict'
// The page talks only to Small talk, which talks to AnyOwl. /state says how things are, each time something changes.

const $ = id => document.getElementById(id)
let now = null, over = false, after = '', going = null

const post = (path, body) => fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}), signal: going?.signal })
const connect = () => post('connect').catch(() => {})
const start = 'anyowl://open' // Starts AnyOwl if it is on this computer.

// step is the one thing that is still to be done before the person can write.
function step() {
  if (over) return { title: 'Small talk has stopped', why: 'Open it again to go on. You can close this page.' }
  const get = { to: now.get, words: 'Get AnyOwl' }
  if (!now.running && now.here) return { title: 'AnyOwl is not running', why: 'Your AI answers through AnyOwl. Start it, and this page goes on by itself.', link: { to: start, words: 'Start AnyOwl' }, or: 'Not on this computer any more?', other: get }
  if (!now.running) return { title: 'Small talk needs AnyOwl', why: 'AnyOwl is a free program that lets apps use the AI you already have. Install it, and this page goes on by itself.', link: get, or: 'Already installed?', other: { to: start, words: 'Start AnyOwl' } }
  if (!now.linked && now.check && now.open) return { title: 'Press Allow in AnyOwl', why: 'Open its page and check that it shows the same code.', check: now.check, link: { to: now.open, words: 'Open AnyOwl' } }
  if (!now.linked && now.check) return { title: 'Press Allow in AnyOwl', why: 'Its page is open in your browser and shows the same code.', check: now.check, or: 'You cannot find it?', other: { press: connect, words: 'Ask again' } }
  if (!now.linked && now.refused) return { title: 'You said no in AnyOwl', why: 'Small talk cannot use your AI. If you change your mind, connect again.', go: 'Connect' }
  if (!now.linked) return { title: 'Chat with the AI you already have', why: now.problem || 'Small talk has no AI of its own. It asks yours, through AnyOwl on this computer.', go: 'Connect' }
  return null
}

function draw() {
  if (!now && !over) return
  const s = step(), talked = !!document.querySelector('.mine')
  $('step').hidden = !s
  $('talk').hidden = $('ask').hidden = !!s
  $('end').hidden = over
  $('who').hidden = !!s
  $('again').hidden = !!s || !talked
  $('send').textContent = going ? 'Stop' : 'Send'
  if (s) {
    $('title').textContent = s.title
    $('why').textContent = s.why
    $('tag').hidden = !s.check
    $('check').textContent = s.check ?? ''
    $('go').hidden = !s.go
    $('go').textContent = s.go ?? ''
    $('link').hidden = !s.link
    if (s.link) lead($('link'), s.link)
    $('more').hidden = !s.other
    $('or').textContent = s.or ?? ''
    if (s.other) lead($('other'), s.other)
    return
  }
  $('who').className = now.ready ? 'on' : ''
  $('ai').textContent = now.ready ? now.ai : now.paused ? 'AnyOwl is paused' : 'No AI is ready'
  if (!talked) hello()
}

function lead(a, { to, words, press }) {
  a.textContent = words
  a.onclick = press ? e => { e.preventDefault(); press() } : null
  a.href = to ?? '#'
  a.target = to?.startsWith('http') ? '_blank' : ''
  a.rel = 'noopener'
}

function hello() {
  const [title, why] = now.ready ? ['Say something', `${now.ai} answers here.`]
    : now.paused ? ['AnyOwl is paused', 'Go on there, and you can write here again.']
    : ['No AI is ready', 'The AnyOwl page says what is missing.']
  const el = document.querySelector('.hello') ?? add('hello', '')
  if (el.dataset.says === title + why) return
  el.dataset.says = title + why
  el.replaceChildren(Object.assign(document.createElement('h1'), { textContent: title }), Object.assign(document.createElement('p'), { textContent: why }))
}

const down = () => { $('talk').scrollTop = 1e9 }
const add = (kind, text) => {
  const el = Object.assign(document.createElement('div'), { className: kind, textContent: text })
  $('talk').append(el)
  down()
  return el
}

async function ask(text) {
  document.querySelector('.hello')?.remove()
  add('mine', text)
  const el = add('answer wait', '')
  going = new AbortController()
  draw()
  await answer(text, el)
  going = null
  draw()
  $('text').focus()
}

async function answer(text, el) {
  const words = el.appendChild(document.createTextNode('')), stopped = going.signal
  const note = (said, kind) => el.append(Object.assign(document.createElement(words.data ? 'small' : 'span'), { textContent: said, className: kind ?? '' }))
  let last
  try {
    const r = await post('ask', { text, after })
    let rest = ''
    for (const from = r.body.pipeThrough(new TextDecoderStream()).getReader(); ;) {
      const { value, done } = await from.read()
      if (done) break
      const lines = (rest + value).split('\n')
      rest = lines.pop()
      for (const line of lines.filter(Boolean)) {
        last = JSON.parse(line)
        const low = $('talk').scrollHeight - $('talk').scrollTop - $('talk').clientHeight < 80
        if (last.type === 'text') words.data += last.text
        if (last.type === 'done') { // This text is the final answer.
          words.data = last.text
          after = last.conversation || after
          note([last.name, last.modelName || last.model].filter(Boolean).join(' · '))
        }
        if (low) down()
      }
    }
  } catch { last = null }
  // AnyOwl has forgotten the conversation, after 60 days for example: the question begins a new one.
  if (last?.code === 'not_found' && after) { after = ''; return answer(text, el) }
  el.classList.remove('wait')
  if (stopped.aborted) note('Stopped')
  else if (last?.type === 'error') note([last.message, last.fix].filter(Boolean).join(' '), 'bad')
  else if (last?.type !== 'done') note('The answer was cut off. Ask again.', 'bad')
  down()
}

const clear = () => { going?.abort(); after = ''; $('talk').replaceChildren(); draw() }
$('go').onclick = connect
$('again').onclick = () => { clear(); $('text').focus() }
$('ask').onsubmit = e => {
  e.preventDefault()
  if (going) return going.abort()
  const text = $('text').value.trim()
  if (!text) return
  $('text').value = ''
  ask(text)
}
$('text').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!going) $('ask').requestSubmit() } }

const news = new EventSource('state')
news.onmessage = e => {
  const was = now
  now = JSON.parse(e.data)
  over = false
  if (now.linked && was && !was.linked && was.running) clear() // A new connection knows nothing of what was said before.
  draw()
  if (now.linked && now.running && !(was?.linked && was.running)) $('text').focus()
}
// The browser tries again by itself. If Small talk does not come back within a few seconds, it has ended.
let gone
news.onerror = () => { gone ??= setTimeout(() => { gone = null; if (news.readyState !== EventSource.OPEN) { over = true; draw() } }, 4000) }
