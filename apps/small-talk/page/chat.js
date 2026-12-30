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

async function answer(text, el, signal) {
  const words = el.appendChild(document.createTextNode(''))
  const note = (said, kind) => el.append(Object.assign(document.createElement(words.data ? 'small' : 'span'), { textContent: said, className: kind ?? '' }))
  let last
  try {
    for await (last of ask(text, after, signal)) {
      const low = $('talk').scrollHeight - $('talk').scrollTop - $('talk').clientHeight < 80
      if (last.type === 'text') words.data += last.text
      if (last.type === 'done') { // This text is the final answer.
        words.data = last.text
        after = last.conversation || after
        note(by(last))
      }
      if (low) down()
    }
  } catch { last = null }
  // AnyOwl has forgotten the conversation, after 60 days for example: the question begins a new one.
  if (last?.code === 'not_found' && after) { after = ''; return answer(text, el, signal) }
  el.classList.remove('wait')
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
