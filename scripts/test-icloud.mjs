import { spawnSync } from 'node:child_process'

// iCloud 仅支持 macOS；其他平台不加载或运行相关测试。
if (process.platform === 'darwin') {
  const result = spawnSync(process.execPath, ['--test', 'scripts/icloud-sync.test.mjs'], { stdio: 'inherit' })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}
