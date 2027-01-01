'use strict'
// What the pages of all apps have in common. The page talks only to its app, which talks to AnyOwl. /state says how things are, each time
// something changes. Until an AI may be asked, one step after the other is shown here; then the page's own part, #app, takes over.
//
//   start({ title, why, again, change })   title and why: what the app is for. again: AnyOwl was connected anew. change: something is new.
//   for await (const event of ask(text, after, signal)) …
//   soon(after)   The person writes. The answer then begins sooner.

const $ = id => document.getElementById(id)
const app = document.title
let now = null, over = false

function start({ title, why, again, change }) {
  $('app').insertAdjacentHTML('afterend', `
    <section id="step" aria-live="polite" hidden>
      <h1 id="title"></h1>
      <p id="why"></p>
      <div id="tag" class="tag" hidden><small>Code</small><b id="check"></b></div>
      <div id="do"><button id="go" class="main" hidden>Connect</button><a id="link" class="main" hidden></a></div>
      <p id="more" hidden><span id="or"></span> <a id="other"></a></p>
    </section>
    <footer id="end"></footer>`)
  $('app').hidden = true
  $('end').textContent = app + ' stops when you close this page.'

  const connect = () => post('connect').catch(() => {})
  const owl = 'anyowl://open' // Starts AnyOwl if it is on this computer.

  // step is the one thing that is still to be done.
  function step() {
    if (over) return { title: app + ' has stopped', why: 'Open it again to go on. You can close this page.' }
    const get = { to: now.get, words: 'Get AnyOwl' }
    if (!now.running && now.here) return { title: 'AnyOwl is not running', why: 'Your AI answers through AnyOwl. Start it, and this page goes on by itself.', link: { to: owl, words: 'Start AnyOwl' }, or: 'Not on this computer any more?', other: get }
    if (!now.running) return { title: app + ' needs AnyOwl', why: 'AnyOwl is a free program that lets apps use the AI you already have. Install it, and this page goes on by itself.', link: get, or: 'Already installed?', other: { to: owl, words: 'Start AnyOwl' } }
    if (now.linked) return null
    if (now.check && now.open) return { title: 'Press Allow in AnyOwl', why: 'Open its page and check that it shows the same code.', check: now.check, link: { to: now.open, words: 'Open AnyOwl' } }
    if (now.check) return { title: 'Press Allow in AnyOwl', why: 'Its page is open in your browser and shows the same code.', check: now.check, or: 'You cannot find it?', other: { press: connect, words: 'Ask again' } }
    if (now.refused) return { title: 'You said no in AnyOwl', why: app + ' cannot use your AI. If you change your mind, connect again.', go: true }
    return { title, why: now.problem || why, go: true }
  }

  function lead(a, { to, words, press }) {
    a.textContent = words
    a.onclick = press ? e => { e.preventDefault(); press() } : null
    a.href = to ?? '#'
    a.target = to?.startsWith('http') ? '_blank' : ''
    a.rel = 'noopener'
  }

  function draw() {
    const s = step()
    $('step').hidden = !s
    $('app').hidden = $('who').hidden = !!s
    $('end').hidden = over
    if (s) {
      $('title').textContent = s.title
      $('why').textContent = s.why
      $('tag').hidden = !s.check
      $('check').textContent = s.check ?? ''
      $('go').hidden = !s.go
      $('link').hidden = !s.link
      if (s.link) lead($('link'), s.link)
      $('more').hidden = !s.other
      $('or').textContent = s.or ?? ''
      if (s.other) lead($('other'), s.other)
    } else {
      $('who').className = now.ready ? 'on' : ''
      $('ai').textContent = now.ready ? now.ai : now.paused ? 'AnyOwl is paused' : 'No AI is ready'
    }
    change(!s)
  }

  $('go').onclick = connect
  let news, gone
  function listen() {
    news?.close()
    news = new EventSource('state')
    news.onmessage = e => {
      const was = now
      now = JSON.parse(e.data)
      over = false
      if (now.linked && was && !was.linked && was.running) again?.() // A new connection knows nothing of what was said before.
      draw()
    }
    // The browser tries again by itself. If the app does not come back within a few seconds, it has ended.
    const mine = news
    news.onerror = () => { gone ??= setTimeout(() => { gone = null; if (mine.readyState !== EventSource.OPEN && news === mine) { over = true; draw() } }, 4000) }
  }
  listen()
  // Ask again every few seconds, so a change made in AnyOwl (an AI allowed, a default changed) shows here without reopening the page.
  setInterval(() => { if (!document.hidden) listen() }, 5000)
}

const post = (path, body, signal) => fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}), signal })

let said = 0
function soon(after) {
  if (!now?.ready || Date.now() - said < 5000) return // On every key would be too often.
  said = Date.now()
  post('soon', { after }).catch(() => {})
}

// ask gives AnyOwl's events as they come. The last one is "done" or "error"; without one, the answer was cut off. Abort the signal to stop.
async function* ask(text, after, signal) {
  said = 0
  const r = await post('ask', { text, after }, signal)
  if (!r.ok) return yield { type: 'error', message: await r.text() }
  let rest = ''
  for (const from = r.body.pipeThrough(new TextDecoderStream()).getReader(); ;) {
    const { value, done } = await from.read()
    if (done) return
    const lines = (rest + value).split('\n')
    rest = lines.pop()
    for (const line of lines) if (line) yield JSON.parse(line)
  }
}

const by = done => [done.name, done.modelName || done.model].filter(Boolean).join(' · ')
const wrong = last => last?.type === 'error' ? [last.message, last.fix].filter(Boolean).join(' ') : 'The answer was cut off. Try again.'
const quiet = () => now.paused ? ['AnyOwl is paused', 'Go on there, and this page can ask again.'] : ['No AI is ready', 'The AnyOwl page says what is missing.']

// picker draws the AI and model choice (#with, #which, #model, #note, and #web where the app searches). The choice is kept by the app
// for the next time; nothing chosen means the default AI and model from AnyOwl, and they stand chosen.
function picker({ busy, changed } = {}) {
  const choose = change => post('choose', Object.assign(now.choice, change)).catch(() => {})
  const answers = () => now.ais.find(a => a.id === now.choice.ai && !a.there) ?? now.ais.find(a => a.default && !a.there) ?? now.ais[0]
  function list(el, rows, value) {
    const says = JSON.stringify(rows)
    if (el.dataset.says !== says) {
      el.dataset.says = says
      el.replaceChildren(...rows.map(([value, textContent, disabled]) => Object.assign(document.createElement('option'), { value, textContent, disabled: !!disabled })))
    }
    el.value = value
    el.disabled = !!busy?.()
  }
  $('which').onchange = e => { choose({ ai: e.target.value, model: '' }); changed?.(); draw() }
  $('model').onchange = e => { choose({ ai: answers().id, model: e.target.value }); draw() }
  if ($('web')) $('web').onchange = e => {
    choose({ noWeb: !e.target.checked })
    if (!now.web && e.target.checked) post('connect').catch(() => {}) // The person has not allowed it yet: AnyOwl asks them.
    draw()
  }
  if ($('allow')) $('allow').onclick = () => post('connect').catch(() => {})
  return function draw() {
    $('with').hidden = !now.ready || !now.ais?.length
    if ($('with').hidden) return
    const a = answers(), models = a.models ?? []
    const picked = a.id === now.choice.ai && models.some(m => m.id === now.choice.model) ? now.choice.model
      : a.default && models.some(m => m.id === now.default.model) ? now.default.model : ''
    list($('which'), now.ais.map(x => [x.id, x.name + (x.default ? ' (default)' : '') + (x.there ? ' (choose it in AnyOwl)' : ''), x.there]), a.id)
    list($('model'), [...(picked && picked === now.default.model && a.default ? [] : [['', 'Usual model']]),
      ...models.map(m => [m.id, m.name + (a.default && m.id === now.default.model ? ' (default)' : '')])], picked)
    $('model').hidden = $('model-label').hidden = !models.length
    if ($('web')) {
      $('web').checked = now.web && a.web && !now.choice.noWeb
      $('web').disabled = !!busy?.() || now.web && !a.web
    }
    if ($('allow')) $('allow').hidden = now.choose
    $('note').textContent = !now.choose ? 'Choosing is not allowed for this app yet.' :
      !now.web && now.check ? `Press Allow in AnyOwl. Its code is ${now.check}.` :
      $('web') && now.web && !a.web ? `${a.name} cannot search here.` : ''
  }
}
