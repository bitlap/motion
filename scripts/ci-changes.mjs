import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// 官网和文档只走独立的轻量检查；前端与流水线脚本不启动原生编译。
// 混合改动取各路径能力的并集，未知路径仍检查全部平台。
export function ciScope(paths) {
  let frontend = false
  let desktop = false
  let ios = false
  for (const path of paths) {
    // 商店展示图只读取演示素材，与应用构建无关。
    if (['scripts/render-app-store-screenshots.mjs', 'scripts/app-store/screenshots.json', 'scripts/app-store/screenshot.html'].includes(path)) continue
    if (/^(site\/|\.github\/workflows\/pages\.yml$|docs\/|README(?:\.[^/]+)?\.md$|(?:AGENTS|CONTRIBUTING|RELEASE_CHECKLIST)\.md$|\.github\/(?:pull_request_template\.md$|ISSUE_TEMPLATE\/))/.test(path)) continue
    if (/^frontend\//.test(path) || /^\.github\/workflows\/(?:android|desktop|ios-testflight|macos-testflight|release-validation)\.yml$/.test(path) ||
        /^scripts\/(?:sign-android\.py|(?:workflow-policy\.test|ci-changes(?:\.test)?|release(?:-notes)?(?:\.test)?|check-release(?:-notes)?)\.mjs)$/.test(path)) { frontend = true; continue }
    if (/^(native\/src\/platform\/(?:desktop|macos)\/|native\/icons\/|native\/(?:tauri\.icloud\.conf\.json|Info(?:\.icloud)?\.plist|Entitlements\.icloud\.plist)$|scripts\/desktop\.mjs$)/.test(path)) desktop = true
    else if (/^(native\/ios\/|native\/plugins\/motion-mobile\/ios\/|native\/tauri\.ios\.conf\.json$|scripts\/(?:ios[.-]|setup-ios-ci\.sh$))/.test(path)) ios = true
    else desktop = ios = true
  }
  return { frontend: frontend || desktop || ios, desktop, ios }
}

export function changedPaths({ base, head = 'HEAD', event }, git = args => execFileSync('git', args, { encoding: 'utf8' })) {
  // 手动运行、首次推送、历史被重写或无法比较时，不冒险跳过检查。
  if (event === 'workflow_dispatch' || !base || /^0+$/.test(base)) return null
  try {
    const range = event === 'pull_request' ? `${base}...${head}` : base
    const args = ['diff', '--name-only', '--no-renames', '-z', range]
    if (event !== 'pull_request') args.push(head)
    return git(args).split('\0').filter(Boolean)
  } catch {
    return null
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const paths = changedPaths({ base: process.env.CI_BASE_SHA, head: process.env.CI_HEAD_SHA, event: process.env.GITHUB_EVENT_NAME })
  const scope = paths === null ? { frontend: true, desktop: true, ios: true } : ciScope(paths)
  const output = Object.entries(scope).map(([name, value]) => `${name}=${value}`).join('\n') + '\n'
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output)
  console.log(output.trim())
}
