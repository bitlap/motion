// 所有平台构建和 TestFlight 上传成功后，才汇总产物并发布统一 Release。
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function prepareRelease({ tag, repository, directory = 'release', notesDirectory = 'docs/releases' }) {
  const version = /^v(\d+\.\d+\.\d+)$/.exec(tag ?? '')?.[1]
  if (!version || !/^[\w.-]+\/[\w.-]+$/.test(repository ?? '')) throw new Error('发布标签必须为 vX.Y.Z，且仓库名称必须有效。')
  const installers = [
    `motion-${version}-macos-arm64.dmg`, `motion-${version}-macos-x64.dmg`,
    `motion-${version}-windows-x64.exe`, `motion-${version}-ios.ipa`,
  ]
  const updates = [`motion-${version}-macos-arm64.app.tar.gz`, `motion-${version}-macos-x64.app.tar.gz`, installers[2]]
  const targets = ['darwin-aarch64', 'darwin-x86_64', 'windows-x86_64']
  const payloads = [...installers, ...updates.slice(0, 2)]
  // 缺少任一安装包或签名时停止，防止把不完整发布设为桌面最新版本。
  const checksums = payloads.map(file => {
    const bytes = readFileSync(join(directory, file))
    if (!bytes.length) throw new Error(`安装包为空：${file}`)
    return `${createHash('sha256').update(bytes).digest('hex')}  ${file}`
  }).join('\n') + '\n'
  const platforms = Object.fromEntries(updates.map((file, index) => {
    const signature = readFileSync(join(directory, file + '.sig'), 'utf8').trim()
    if (!signature) throw new Error(`缺少更新签名：${file}`)
    return [targets[index], { signature, url: `https://github.com/${repository}/releases/download/${tag}/${file}` }]
  }))
  const notes = join(notesDirectory, `${version}.md`)
  const body = readFileSync(notes, 'utf8')
  if (!['macOS', 'Windows', 'iOS'].every(platform => body.includes(`## ${platform}\n`))) throw new Error('发布说明必须包含 macOS、Windows 和 iOS 章节。')
  writeFileSync(join(directory, 'latest.json'), JSON.stringify({ version, platforms }, null, 2) + '\n')
  writeFileSync(join(directory, 'SHA256SUMS.txt'), checksums)
  return { version, notes, files: [...payloads, 'latest.json', 'SHA256SUMS.txt'] }
}

function gh(args, optional = false) {
  const result = spawnSync('gh', args, { encoding: 'utf8' })
  if (result.error || (!optional && result.status !== 0)) throw new Error(result.stderr || 'GitHub 发布失败。')
  return result
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { RELEASE_TAG: tag, GH_REPO: repository, GITHUB_SHA: commit } = process.env
  if (!/^[a-f0-9]{40}$/.test(commit ?? '') || process.env.GITHUB_REF_TYPE !== 'tag') throw new Error('统一发布仅支持实际版本标签。')
  const prepared = prepareRelease({ tag, repository })
  const existing = gh(['api', `repos/${repository}/commits/${tag}`, '--jq', '.sha'])
  if (existing.stdout.trim() !== commit) throw new Error('发布标签与当前构建提交不一致。')
  const release = gh(['release', 'view', tag, '--json', 'isDraft', '--jq', '.isDraft'], true)
  if (release.status === 0 && release.stdout.trim() === 'false') {
    console.log('此版本已公开发布，不覆盖已发布安装包。')
    process.exit(0)
  }
  if (release.status !== 0) gh(['release', 'create', tag, '--verify-tag', '--draft', '--title', `Motion ${prepared.version}`, '--notes-file', prepared.notes])
  else gh(['release', 'edit', tag, '--title', `Motion ${prepared.version}`, '--notes-file', prepared.notes])
  gh(['release', 'upload', tag, ...prepared.files.map(file => join('release', file)), '--clobber'])
  gh(['release', 'edit', tag, '--draft=false', '--latest'])
  console.log(`Motion ${prepared.version} 已统一发布。`)
}
