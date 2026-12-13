import { pathToFileURL } from 'node:url'

// 独立渠道不能沿用原统一工作流的计数器；从新号段开始，防止拆分后回退到构建 1。
// 用 Apple 允许的 4.2.2 位格式编码 run_number，同一次任务重跑保持不变。
export function appleBuildNumber(runNumber) {
  if (!/^[1-9]\d*$/.test(String(runNumber))) throw new Error('缺少有效的 GitHub run_number。')
  const run = Number(runNumber)
  if (!Number.isSafeInteger(run) || run >= 90_000_000) throw new Error('Apple 构建号已超出预留号段。')
  return `${1000 + Math.floor(run / 10000)}.${Math.floor(run / 100) % 100}.${run % 100}`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(`MOTION_BUILD_NUMBER=${appleBuildNumber(process.env.GITHUB_RUN_NUMBER)}`)
}
