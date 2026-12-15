import { readFileSync } from 'node:fs'
import { validateReleaseNotes } from './release-notes.mjs'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const platforms = validateReleaseNotes(version, readFileSync(`docs/releases/${version}.md`, 'utf8'))
console.log(`${version} 发布说明已覆盖：${platforms.join('、')}`)
