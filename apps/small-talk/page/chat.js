'use strict'
// A chat: what is written goes to the AI, and the conversation goes on with each question.

let after = '', going = null, shown = false

const down = () => { $('talk').scrollTop = 1e9 }
const add = (kind, text) => {
  const el = Object.assign(document.createElement('div'), { className: kind, textContent: text })
  $('talk').append(el)
  down()
  return el
}

function draw() {
  const talked = !!document.querySelector('.mine')
  $('again').hidden = !shown || !talked
  $('send').textContent = going ? 'Stop' : 'Send'
  if (shown && !talked) hello()
  if (shown) choices()
}

// The AI, its model and the search are chosen below the text. The app keeps the choice for the next time.
const choose = change => post('choose', Object.assign(now.choice, change)).catch(() => {})
const answers = () => now.ais.find(a => a.id === now.choice.ai && !a.there) ?? now.ais[0]
function list(el, rows, value) {
  const says = JSON.stringify(rows)
  if (el.dataset.says !== says) {
    el.dataset.says = says
    el.replaceChildren(...rows.map(([value, textContent, disabled]) => Object.assign(document.createElement('option'), { value, textContent, disabled: !!disabled })))
  }
  el.value = value
  el.disabled = !!going
}
function choices() {
  $('with').hidden = !now.ready || !now.ais?.length
  if ($('with').hidden) return
  const a = answers(), models = a.models ?? [], known = a.id === now.choice.ai && models.some(m => m.id === now.choice.model)
  list($('which'), now.ais.map(x => [x.id, x.there ? x.name + ' (choose it in AnyOwl)' : x.name, x.there]), a.id)
  list($('model'), [['', 'Usual model'], ...models.map(m => [m.id, m.name])], known ? now.choice.model : '')
  $('model').hidden = !models.length
  $('web').checked = now.web && a.web && !now.choice.noWeb
  $('web').disabled = !!going || now.web && !a.web
  $('note').textContent = !now.web && now.check ? `Press Allow in AnyOwl. Its code is ${now.check}.` : now.web && !a.web ? `${a.name} cannot search here.` : ''
}
$('which').onchange = e => {
  choose({ ai: e.target.value, model: '' })
  if (after) add('turn', `${answers().name} answers now. It does not know what was said before.`)
  after = '' // A conversation stays with the AI that it began with.
  draw()
}
$('model').onchange = e => { choose({ ai: answers().id, model: e.target.value }); draw() }
$('web').onchange = e => {
  choose({ noWeb: !e.target.checked })
  if (!now.web && e.target.checked) post('connect').catch(() => {}) // The person has not allowed it yet: AnyOwl asks them.
  draw()
}

function hello() {
  const [title, why] = now.ready ? ['Say something', `${now.ai} answers here.`] : quiet()
  const el = document.querySelector('.hello') ?? add('hello', '')
  if (el.dataset.says === title + why) return
  el.dataset.says = title + why
  el.replaceChildren(Object.assign(document.createElement('h1'), { textContent: title }), Object.assign(document.createElement('p'), { textContent: why }))
}

async function say(text) {
  document.querySelector('.hello')?.remove()
  add('mine', text)
  const el = add('answer wait', '')
  going = new AbortController()
  draw()
  await answer(text, el, going.signal)
  going = null
  draw()
  $('text').focus()
}

// linked makes the addresses of pages in an answer something to press. Everything else stays text.
const link = (href, words) => Object.assign(document.createElement('a'), { href, target: '_blank', rel: 'noreferrer', textContent: words || new URL(href).host })
function linked(text) {
  const out = []
  let from = 0
  for (const m of text.matchAll(/\[([^\[\]\n]+)\]\((https?:\/\/[^\s()]+)\)|https?:\/\/[^\s<>"'()\[\]\u3000-\u303f\uff00-\uffef]+/g)) {
    const at = m[2] ?? m[0].replace(/[.,;:!?]+$/, '')
    if (!URL.canParse(at)) continue
    out.push(text.slice(from, m.index), link(at, m[1] ?? at))
    from = m.index + (m[2] ? m[0].length : at.length)
  }
  return [...out, text.slice(from)]
}

async function answer(text, el, signal) {
  const words = el.appendChild(document.createTextNode(''))
  const note = (said, kind) => el.appendChild(Object.assign(document.createElement(words.data ? 'small' : 'span'), { textContent: said, className: kind ?? '' }))
  const search = el.appendChild(Object.assign(document.createElement('div'), { className: 'search' }))
  let last
  try {
    for await (last of ask(text, after, signal)) {
      const low = $('talk').scrollHeight - $('talk').scrollTop - $('talk').clientHeight < 80
      if (last.type === 'text') words.data += last.text
      if (last.type === 'doing' && last.what) search.textContent = 'Searching the web: ' + last.what
      if (last.type === 'done') { // This text is the final answer.
        words.data = last.text
        words.replaceWith(...linked(last.text))
        after = last.conversation || after
        search.remove()
        const more = (last.sources ?? []).filter(s => /^https?:/.test(s.url) && !last.text.includes(s.url))
        if (more.length) note('Sources: ').append(...more.flatMap((s, i) => [i ? ' · ' : '', link(s.url, s.title)]))
        note([by(last), last.did?.length && 'searched the web'].filter(Boolean).join(' · '))
      }
      if (low) down()
    }
  } catch { last = null }
  // AnyOwl has forgotten the conversation, after 60 days for example: the question begins a new one.
  if (last?.code === 'not_found' && after) { after = ''; return answer(text, el, signal) }
  el.classList.remove('wait')
  search.remove()
  if (signal.aborted) note('Stopped')
  else if (last?.type !== 'done') note(wrong(last), 'bad')
  down()
}

const clear = () => { going?.abort(); after = ''; $('talk').replaceChildren(); draw() }
$('again').onclick = () => { clear(); $('text').focus() }
$('ask').onsubmit = e => {
  e.preventDefault()
  if (going) return going.abort()
  const text = $('text').value.trim()
  if (!text) return
  $('text').value = ''
  say(text)
}
$('text').oninput = () => { if (!going && $('text').value.trim()) soon(after) }
$('text').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!going) $('ask').requestSubmit() } }

start({
  title: 'Chat with the AI you already have',
  why: 'Small talk has no AI of its own. It asks yours, through AnyOwl on this computer.',
  again: clear,
  change(open) {
    const first = open && !shown
    shown = open
    draw()
    if (first) $('text').focus()
  },
})
