import { fileURLToPath } from 'node:url'
import { run } from '@tauri-apps/cli'

// 显式指定工程位置，避免依赖 Tauri 默认的目录发现规则；Windows 同样适用。
process.env.TAURI_APP_PATH = fileURLToPath(new URL('../native', import.meta.url))
process.env.TAURI_FRONTEND_PATH = fileURLToPath(new URL('..', import.meta.url))
try {
  await run(process.argv.slice(2), 'npm run desktop --')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
