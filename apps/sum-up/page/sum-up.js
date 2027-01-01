'use strict'
// A text file goes to the AI, and what it says in short comes back. The page reads the file itself: AnyOwl gives apps no files.

const most = 1_000_000 // letters
let going = null, shown = false

const choices = picker({ busy: () => going })
function draw() {
  const [title, why] = now?.ready ? ['Drop a text file here', 'You can also paste text.'] : now ? quiet() : ['', '']
  $('ready').textContent = title
  $('hint').textContent = why
  $('pick').hidden = !now?.ready
  if (now) choices()
}

const no = why => { back(); $('bad').textContent = why; $('bad').hidden = false }
const back = () => { going?.abort(); going = null; $('bad').hidden = true; $('drop').hidden = false; $('short').hidden = true; $('file').value = '' }

// read tells which letters a file is written in. Older programs, like the Notepad of some years ago, did not write UTF-8.
function read(bytes) {
  const [a, b] = new Uint8Array(bytes)
  const as = a === 0xff && b === 0xfe ? ['utf-16le'] : a === 0xfe && b === 0xff ? ['utf-16be'] : ['utf-8', 'big5', 'gb18030', 'windows-1252']
  for (const kind of as) {
    try {
      const text = new TextDecoder(kind, { fatal: true }).decode(bytes)
      if (!/[\0-\x08\x0e-\x1a]/.test(text)) return text
    } catch { /* Not this one. */ }
  }
  return null
}

async function take(file) {
  if (!file || !shown || !now.ready) return
  if (file.size > most * 4) return no('This file is too long.')
  const text = read(await file.arrayBuffer())
  if (text === null) return no(`${file.name} is not a text file. Open it, copy its text and paste it here.`)
  await sum(text, file.name)
}

async function sum(text, name) {
  if (!text.trim()) return no(name ? `${name} is empty.` : 'There is no text.')
  if (text.length > most) return no('This text is too long.')
  going?.abort()
  const mine = going = new AbortController()
  $('drop').hidden = true
  $('short').hidden = false
  $('of').textContent = name || 'Your text'
  $('by').textContent = ''
  $('copy').hidden = true
  $('another').textContent = 'Stop'
  const words = $('words')
  words.textContent = ''
  words.className = 'wait'
  let last
  try {
    for await (last of ask(text, '', mine.signal)) {
      if (mine !== going) return
      if (last.type === 'text') words.textContent += last.text
      if (last.type === 'done') { words.textContent = last.text; $('by').textContent = by(last) }
    }
  } catch { last = null }
  if (mine !== going) return
  going = null
  words.className = ''
  $('another').textContent = 'Another file'
  if (last?.type !== 'done') { words.textContent = wrong(last); words.className = 'bad' } else $('copy').hidden = false
}

$('pick').onclick = () => { soon(''); $('file').click() }
$('file').onchange = () => take($('file').files[0])
$('another').onclick = back
$('copy').onclick = async () => {
  await navigator.clipboard.writeText($('words').textContent)
  $('copy').textContent = 'Copied'
  setTimeout(() => { $('copy').textContent = 'Copy' }, 1500)
}
// A file can be dropped anywhere on the page. A browser would open it otherwise.
let inside = 0
const mark = on => document.body.classList.toggle('over', on && shown && now.ready)
addEventListener('dragenter', e => { e.preventDefault(); inside++; mark(true); soon('') })
addEventListener('dragleave', () => { if (--inside <= 0) { inside = 0; mark(false) } })
addEventListener('dragover', e => e.preventDefault())
addEventListener('drop', e => { e.preventDefault(); inside = 0; mark(false); take(e.dataTransfer.files[0]) })
addEventListener('paste', e => {
  if (!shown || !now.ready) return
  const file = e.clipboardData.files[0]
  file ? take(file) : sum(e.clipboardData.getData('text'))
})

start({
  title: 'The short version of any text',
  why: 'Sum up has no AI of its own. It asks yours, through AnyOwl on this computer.',
  change(open) { shown = open; draw() },
})
