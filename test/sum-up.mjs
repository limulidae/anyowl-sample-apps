// Sum up in each language, with a real AnyOwl whose AI only pretends: the first time it asks to connect, the second time it only answers.
// node test/sum-up.mjs <the program> | all
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { owl } from './lib.mjs'

const every = {
  JavaScript: ['node', 'sum-up.mjs'], Python: ['python3', 'sum-up.py'], PHP: ['php', 'sum-up.php'], Java: ['java', 'SumUp.java'],
  'C#': ['dotnet', 'run', '--project', 'csharp', '--'],
}
const wanted = process.argv[2] === 'all' ? every : { [process.argv[2]]: [resolve(process.argv[2])] }
const o = owl(), file = join(o.root, 'My notes 筆記.txt'), want = 'It is about three things: 一, two and three.'
writeFileSync(file, `A long text, "with quotes",\n and 長 letters. <<say ${want}>>`)
const run = ([c, ...a], where, typed) => {
  const p = spawn(c, typed === undefined ? [...a, file] : a, { cwd: 'sum-up', env: { ...o.env, XDG_CONFIG_HOME: where, APPDATA: where, HOME: process.platform === 'darwin' ? where : o.env.HOME } }), r = { out: '', err: '' }
  p.stdout.setEncoding('utf8').on('data', s => { r.out += s })
  p.stderr.setEncoding('utf8').on('data', s => { r.err += s })
  p.stdin.end(typed ?? '')
  r.end = new Promise(go => p.on('close', go))
  return r
}
let failed = false
const deadline = setTimeout(() => { console.log('NOT  it takes too long'); process.exit(1) }, 170_000)
try {
  o.start()
  const person = await o.person()
  for (const [name, command] of Object.entries(wanted)) {
    const where = join(o.root, 'settings-' + Object.keys(wanted).indexOf(name)), first = run(command, where)
    const asked = await Promise.race([person.asked(), first.end.then(() => null)])
    await new Promise(r => setTimeout(r, 400))
    const shown = asked && (first.out + first.err).includes(asked.check)
    if (asked) await person.say(asked.id, true)
    await first.end
    const again = run(command, where), code = await again.end
    let bad = !asked ? 'it never asked to be connected' : !shown ? 'it did not show the four letters' : !first.out.includes(want) ? 'the first answer is wrong' : again.out.trim() !== want || code ? 'the second time it says something else' : ''
    if (!bad && process.argv[2] !== 'all') { // What a terminal writes when a file is dropped onto it.
      const dropped = run(command, where, (process.platform === 'win32' ? `"${file}"` : file.replace(/ /g, '\\ ')) + '\n\n')
      await dropped.end
      if (!dropped.out.includes(want)) { bad = 'it does not take a file that is dropped onto it'; first.out += dropped.out + dropped.err }
    }
    if (bad) { failed = true; console.log(`NOT  ${name}: ${bad}\n--- first\n${first.out}${first.err}--- again\n${again.out}${again.err}`) } else console.log('ok   ' + name)
  }
} catch (e) { failed = true; console.log('NOT  ' + e.stack) }
o.end()
clearTimeout(deadline)
process.exit(failed ? 1 : 0)
