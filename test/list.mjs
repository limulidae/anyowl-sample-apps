// Looks whether anyowl.json and the files in dist/ belong together, as https://github.com/limulidae/AnyOwl/blob/main/spec/apps.md asks.
// node test/list.mjs           after pack/build.sh on a Mac and on another system
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'

const wrong = [], no = (bad, words) => bad && wrong.push(words)
const { apps } = JSON.parse(readFileSync('anyowl.json', 'utf8')), there = new Set(readdirSync('dist')), named = new Set(), names = new Set()
const inside = (...c) => execFileSync(c[0], c.slice(1), { encoding: 'utf8' }).split('\n').filter(Boolean)
no(!apps?.length, 'it names no app')
for (const { name, about, files } of apps) {
  no(!name || [...name].length > 40, `${name}: the name is not 1 to 40 characters`)
  no(names.has(name), `${name}: two apps have this name`)
  no(!about || [...about].length > 80 || about.includes('\n'), `${name}: about is not one line of up to 80 characters`)
  names.add(name)
  for (const [system, file] of Object.entries(files)) {
    const kind = /^(windows|mac|linux)(-x64|-arm64)?$/.exec(system)?.[1]
    named.add(file)
    if (!kind) { wrong.push(`${name}: there is no system ${system}`); continue }
    if (!there.has(file)) { wrong.push(`${name}: the build makes no ${file}`); continue }
    if (kind === 'windows') no(!file.endsWith('.exe') || readFileSync('dist/' + file).toString('latin1', 0, 2) !== 'MZ', `${file} is not an .exe`)
    if (kind === 'mac') {
      const tops = new Set(inside('unzip', '-Z1', 'dist/' + file).map(f => f.split('/')[0]))
      no(tops.size !== 1 || ![...tops][0].endsWith('.app'), `${file} is not one .app but: ${[...tops].join(', ')}`)
    }
    if (kind === 'linux') {
      const all = inside('tar', '-tvzf', 'dist/' + file)
      no(all.length !== 1 || !/^-rwxr?-?x/.test(all[0]), `${file} is not one program that may run: ${all.join(', ')}`)
    }
  }
}
for (const file of there) no(!named.has(file), `anyowl.json does not name ${file}`)
for (const w of wrong) console.log('NOT  ' + w)
if (!wrong.length) console.log(`ok   ${names.size} apps, ${named.size} files`)
process.exit(wrong.length ? 1 : 0)
