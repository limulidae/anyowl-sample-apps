// Summarizes a text file with the AI you already have. Run: npm install && node sum-up.mjs notes.txt
import { readFile } from 'node:fs/promises'
import { connect } from 'anyowl'

const ai = await connect({ app: 'Sum up', about: 'Sums up text files you give it' })
const text = await readFile(process.argv[2], 'utf8')
for await (const words of ai.ask(text, { system: 'Sum up the text in three short sentences, in its own language.' })) process.stdout.write(words)
console.log()
