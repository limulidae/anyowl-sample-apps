// Writes the pictures into the log, for whoever cannot fetch them any other way.
import { readdirSync, readFileSync } from 'node:fs'

for (const f of readdirSync('pictures')) {
  for (const part of readFileSync('pictures/' + f).toString('base64').match(/.{1,60000}/g)) await new Promise(r => process.stdout.write(`PICTURE ${process.argv[2]}-${f} ${part}\n`, r))
}
