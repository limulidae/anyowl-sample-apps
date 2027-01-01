// Small talk as a person meets it, with a real AnyOwl whose AI only pretends: node test/small-talk.mjs <the program>
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { meet, owl, until, wait } from './lib.mjs'

const o = owl()
await meet(process.argv[2], o, async ({ context, page, title, shot, button, start, again }) => {
  let first = await start()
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
  assert.ok(await page.locator('#which').isVisible() && await page.locator('#model').isVisible(), 'the AI and model choice stands on the page')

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

  // Who answers, with which model, and whether it may search. Most open models cannot, and the page says so.
  const which = page.locator('#which'), model = page.locator('#model'), web = page.locator('#web'), note = page.locator('#note')
  await page.getByText('cannot search here', { exact: false }).waitFor()
  assert.ok(await web.isDisabled())
  if (process.platform !== 'win32') {
    const last = page.locator('.answer small').last(), app = (await person.apps()).find(a => a.name === 'Small talk').id
    const answered = async words => { await say(words); await page.locator('.answer.wait').waitFor({ state: 'detached' }) }
    o.claude()
    await person.look()
    await which.locator('option', { hasText: 'Claude' }).waitFor({ state: 'attached' })
    await which.selectOption('ollama')
    await answered('Good morning <<say Good morning!>>')
    assert.match(await last.textContent(), /^Ollama/)
    await which.selectOption('claude')
    await page.getByText('Another AI answers now.', { exact: false }).waitFor()
    await until('the search is on by default', () => web.isChecked())
    await model.selectOption('opus')
    await answered('hello')
    assert.match(await last.textContent(), /^Claude/)
    assert.ok(/--model","opus/.test(o.asked()), o.asked())
    await page.locator('#search').click()
    await until('the search is off', async () => !await web.isChecked())
    await answered('hello again')
    assert.ok(/--model","opus/.test(o.asked()), o.asked())
    await page.locator('#search').click()
    if (process.platform === 'linux') assert.deepEqual(JSON.parse(readFileSync(join(o.root, 'settings/Small talk/choice.json'))), { ai: 'claude', model: 'opus', noWeb: false })
    console.log('ok   the AI, its model and the search are chosen on the page, and the app keeps that')

    // An app that was not allowed to search asks for it, and goes on meanwhile.
    await person.may(app, { choose: true })
    await until('the switch is off', async () => !await web.isChecked() && !await web.isDisabled())
    await page.locator('#search').click()
    asked = await person.asked()
    await note.getByText(asked.check, { exact: false }).waitFor()
    await shot('7-may-it-search')
    await person.say(asked.id, true, { web: true, choose: true })
    await until('it may search', () => web.isChecked())
    assert.equal(await note.textContent(), '')

    // What an answer says of its pages. The AI here only pretends, so its words are made up.
    await button('New chat')
    const said = [{ type: 'doing', what: 'cherry blossom Kyoto this year', ok: true }, { type: 'done', name: 'Claude', modelName: 'Opus', did: [{ tool: 'WebSearch' }],
      text: 'The first trees open in the last week of March. Early April is the best time to walk along the river.\n\nhttps://example.com/kyoto/blossom.', sources: [{ url: 'https://example.com/kyoto/blossom', title: 'x' }, { url: 'https://example.org/spring', title: 'Spring in Japan' }, { url: 'javascript:alert(1)' }] }]
    await page.route('**/ask', route => route.fulfill({ contentType: 'application/x-ndjson', body: said.map(e => JSON.stringify(e) + '\n').join('') }))
    await answered('When do the cherry trees bloom in Kyoto?')
    assert.deepEqual(await page.locator('.answer a').evaluateAll(all => all.map(a => a.href)), ['https://example.com/kyoto/blossom', 'https://example.org/spring'])
    assert.match(await last.textContent(), /searched the web$/)
    await shot('7-searched')
    await page.unroute('**/ask')
    console.log('ok   an answer shows its pages')
    await button('New chat')
    await title('Say something')
  }

  assert.ok(new URL(/http:\S+/.exec(again())[0]).origin === new URL(first.at).origin && !first.ended)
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
})
