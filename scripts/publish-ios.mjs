import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const { RELEASE_TAG: tag, GH_REPO: repository, GITHUB_SHA: commit, RUNNER_TEMP: temporary } = process.env
if (!/^ios-v\d+\.\d+\.\d+$/.test(tag ?? '') || !repository || !/^[a-f0-9]{40}$/.test(commit ?? '') || !temporary) throw new Error('iOS 发布上下文不完整。')
function gh(args, optional = false) {
  const result = spawnSync('gh', args, { encoding: 'utf8' })
  if (result.error || (!optional && result.status !== 0)) throw new Error(result.stderr || 'GitHub 发布失败。')
  return result
}
const existing = gh(['api', `repos/${repository}/commits/${tag}`, '--jq', '.sha'], true)
if (existing.status === 0 && existing.stdout.trim() !== commit) throw new Error('发布标签已指向其他提交。')
const release = gh(['release', 'view', tag, '--json', 'isDraft', '--jq', '.isDraft'], true)
if (release.status === 0 && release.stdout.trim() === 'false') {
  console.log('此 iOS 版本已经发布，不覆盖已发布的安装包。')
  process.exit(0)
}
if (release.status !== 0) {
  const notes = join(temporary, 'motion-ios-release.md')
  writeFileSync(notes, `Motion iOS ${tag.slice(5)}，面向 iPhone 与 iPad，最低支持 iOS 16.4。\n\n与桌面版共用编辑器、数据格式和同步协议，适配手机全屏导航和底部操作面板。\n\n附件为 App Store Connect 分发签名 IPA，不能通过下载 IPA 直接安装。流水线已将此构建上传到 App Store Connect，TestFlight 可用状态以 Apple 处理及测试组分发结果为准。用户安装渠道为 TestFlight 或 App Store，开放后会在项目 README 公布入口。此流水线不自动提交商店审核或公开发布。\n\n此版本独立于桌面发布，不修改桌面更新清单。桌面安装包请见 [桌面最新版本](https://github.com/${repository}/releases/latest)。\n`)
  gh(['release', 'create', tag, ...(process.env.GITHUB_REF_TYPE === 'tag' ? ['--verify-tag'] : ['--target', commit]), '--draft', '--latest=false', '--title', `Motion iOS ${tag.slice(5)}`, '--notes-file', notes])
}
gh(['release', 'upload', tag, `release/motion-${tag.slice(5)}-ios.ipa`, 'release/SHA256SUMS.txt', '--clobber'])
// iOS 正式发布也不参与 GitHub latest，防止桌面更新器误读移动版本。
gh(['release', 'edit', tag, '--draft=false', '--latest=false'])
console.log('iOS Release 已发布，桌面 latest 保持不变。')
