// Small talk as a person meets it, in a real browser and with a real AnyOwl whose AI only pretends. Pictures go to pictures/.
// node test/small-talk.mjs <the program>
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { owl, until, wait } from './lib.mjs'

const program = resolve(process.argv[2]), o = owl(), wrong = []
const env = { ...o.env, SMALL_TALK_NO_BROWSER: '1', SMALL_TALK_ALONE: '1' }
mkdirSync('pictures', { recursive: true })
const start = async () => {
  const p = spawn(program, { env }), one = { p, said: '', ended: false }
  p.stdout.setEncoding('utf8').on('data', s => { one.said += s })
  p.stderr.pipe(process.stderr)
  p.on('exit', code => { one.ended = true; one.code = code })
  one.at = await until('the address of the page', () => /http:\S+/.exec(one.said)?.[0])
  return one
}
const deadline = setTimeout(() => { console.log('NOT  it takes too long'); process.exit(1) }, 150_000)
const browser = await chromium.launch({ channel: 'chrome' })
let first
try {
  const context = await browser.newContext({ viewport: { width: 1000, height: 720 }, reducedMotion: 'reduce' })
  context.setDefaultTimeout(15_000)
  const page = await context.newPage()
  page.on('pageerror', e => wrong.push(e.message))
  const title = async (words, p = page) => { await p.getByRole('heading', { name: words, exact: true }).waitFor(); console.log('ok   ' + words) }
  const shot = async (name, p = page) => {
    for (const [kind, size, colorScheme] of [['', [1000, 720], 'light'], ['-dark', [1000, 720], 'dark'], ['-phone', [390, 780], 'light']]) {
      if (kind && process.env.FEW) continue
      await p.setViewportSize({ width: size[0], height: size[1] })
      await p.emulateMedia({ colorScheme })
      await wait(150)
      const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      if (wide > 0) wrong.push(`${name}${kind} is ${wide} too wide`)
      await p.screenshot({ path: `pictures/${name}${kind}.jpg`, type: 'jpeg', quality: 80 })
    }
    await p.setViewportSize({ width: 1000, height: 720 })
    await p.emulateMedia({ colorScheme: 'light' })
  }
  const button = name => page.getByRole('button', { name, exact: true }).click()

  first = await start()
  await page.goto(first.at)
  await title('Small talk needs AnyOwl')
  assert.match(await page.getByRole('link', { name: 'Get AnyOwl' }).getAttribute('href'), /INSTALL\.md#(windows|mac|linux)$/)
  await shot('1-no-anyowl')

  o.start()
  await title('Chat with the AI you already have')
  await shot('2-connect')
  await button('Connect')
  await title('Press Allow in AnyOwl')
  let person = await o.person(), asked = await person.asked()
  assert.equal(await page.locator('#check').textContent(), asked.check)
  await shot('3-code')
  await person.say(asked.id, false)
  await title('You said no in AnyOwl')
  await shot('4-no')

  await button('Connect')
  await title('Press Allow in AnyOwl')
  const theirs = await context.newPage()
  await theirs.goto(o.page())
  await theirs.getByRole('button', { name: 'Allow', exact: true }).waitFor()
  await wait(1500) // A yes counts only after it could be read.
  await theirs.screenshot({ path: 'pictures/5-anyowl-asks.jpg', type: 'jpeg', quality: 80 })
  await theirs.getByRole('button', { name: 'Allow', exact: true }).click()
  await title('Say something')
  await shot('6-ready')

  const say = async words => { await page.locator('#text').fill(words); await page.keyboard.press('Enter') }
  await say('Which tea is good in the afternoon? <<say A light oolong. It wakes you up a little, and you still sleep at night.>>')
  await page.locator('.answer small').waitFor()
  assert.equal(await page.locator('.answer').first().evaluate(e => e.firstChild.data), 'A light oolong. It wakes you up a little, and you still sleep at night.')
  // The pictures show only what a person would write.
  await page.locator('.mine').first().evaluate(e => { e.textContent = 'Which tea is good in the afternoon?' })
  await shot('7-answer')
  await say('And 晚上呢? <<say 洋甘菊茶。>>')
  await page.getByText('洋甘菊茶。', { exact: false }).last().waitFor()
  await until('two answers', async () => await page.locator('.answer small').count() === 2)
  await say('Think long <<wait 30>>')
  await button('Stop')
  await page.getByText('Stopped', { exact: true }).waitFor()
  console.log('ok   an answer, a second one, and a stop')
  await button('New chat')
  await title('Say something')

  const [again] = [spawnSync(program, { env, encoding: 'utf8', timeout: 10_000 })]
  assert.ok(new URL(/http:\S+/.exec(again.stdout)[0]).origin === new URL(first.at).origin && !first.ended)
  console.log('ok   a second start gives another page of the first')
  const stranger = await fetch(new URL(first.at).origin + '/state')
  assert.equal(stranger.status, 403)

  o.stop()
  await title('AnyOwl is not running')
  await shot('8-not-running')
  o.start()
  await title('Say something')
  person = await o.person()
  await person.cut((await person.apps()).find(a => a.name === 'Small talk').id)
  await title('Chat with the AI you already have')

  await page.reload()
  await wait(2000)
  assert.ok(!first.ended, 'it ended when the page was loaded again')
  const last = await context.newPage()
  await page.close()
  await until('the end after the page was closed', () => first.ended, 15)
  console.log('ok   it ends when its page is closed')

  first = await start()
  await last.goto(first.at)
  await title('Chat with the AI you already have', last)
  first.p.kill()
  await title('Small talk has stopped', last)
  await shot('9-stopped', last)
} catch (e) {
  wrong.push(e.stack)
  for (const c of browser.contexts()) for (const [i, p] of c.pages().entries()) await p.screenshot({ path: `pictures/wrong-${i}.jpg`, type: 'jpeg' }).catch(() => {})
}
first?.p.kill()
await browser.close()
o.end()
clearTimeout(deadline)
for (const w of wrong) console.log('NOT  ' + w)
process.exit(wrong.length ? 1 : 0)
