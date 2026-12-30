// Sum up in each language, with a real AnyOwl whose AI only pretends: the first time it asks to connect, the second time it only answers.
// node test/languages.mjs [JavaScript …]
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { owl } from './lib.mjs'

const every = {
  JavaScript: ['node', 'sum-up.mjs'], Python: ['python3', 'sum-up.py'], PHP: ['php', 'sum-up.php'], Java: ['java', 'SumUp.java'],
  'C#': ['dotnet', 'run', '--project', 'csharp', '--'], Go: ['go', 'run', 'sum-up.go'],
}
const wanted = process.argv.length > 2 ? Object.fromEntries(process.argv.slice(2).map(name => [name, every[name]])) : every
const o = owl(), file = join(o.root, 'My notes 筆記.txt'), want = 'It is about three things: 一, two and three.'
writeFileSync(file, `A long text, "with quotes",\n and 長 letters. <<say ${want}>>`)
const run = ([c, ...a], where) => {
  const p = spawn(c, [...a, file], { cwd: 'sum-up', env: { ...o.env, XDG_CONFIG_HOME: where, APPDATA: where } }), r = { out: '', err: '' }
  p.stdout.setEncoding('utf8').on('data', s => { r.out += s })
  p.stderr.setEncoding('utf8').on('data', s => { r.err += s })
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
    const bad = !asked ? 'it never asked to be connected' : !shown ? 'it did not show the four letters' : !first.out.includes(want) ? 'the first answer is wrong' : again.out.trim() !== want || code ? 'the second time it says something else' : ''
    if (bad) { failed = true; console.log(`NOT  ${name}: ${bad}\n--- first\n${first.out}${first.err}--- again\n${again.out}${again.err}`) } else console.log('ok   ' + name)
  }
} catch (e) { failed = true; console.log('NOT  ' + e.stack) }
o.end()
clearTimeout(deadline)
process.exit(failed ? 1 : 0)
