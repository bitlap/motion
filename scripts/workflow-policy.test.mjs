import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { parse } from 'yaml'

const workflows = Object.fromEntries(readdirSync('.github/workflows').filter(file => file.endsWith('.yml'))
  .map(file => [file, parse(readFileSync(`.github/workflows/${file}`, 'utf8'))]))
const releases = ['desktop.yml', 'ios-testflight.yml', 'macos-testflight.yml']

test('三个发布渠道独立且只接受 v* tag，不允许 PR、分支、手动或其他工作流启动', () => {
  for (const file of releases) {
    const workflow = workflows[file]
    assert.deepEqual(workflow.on, { push: { tags: ['v*'] } }, file)
    assert.equal(workflow.concurrency['cancel-in-progress'], false, file)
    assert.equal(workflow.jobs.validate.uses, './.github/workflows/release-validation.yml', file)
    assert.ok(!JSON.stringify(workflow).includes('inputs.release_tag'), file)
    for (const job of Object.values(workflow.jobs)) {
      assert.ok(!releases.some(release => job.uses?.endsWith(`/${release}`)), file)
    }
  }
})

test('普通 CI 不调用发布渠道、不构建安装包或商店 Universal，纯前端由范围判断跳过原生检查', () => {
  const ci = workflows['ci.yml']
  assert.deepEqual(Object.keys(ci.on).sort(), ['pull_request', 'push', 'workflow_dispatch'])
  assert.deepEqual(ci.on.push, { branches: ['master'] })
  assert.ok(!ci.jobs['macos-testflight'])
  for (const [name, job] of Object.entries(ci.jobs)) {
    assert.ok(!job.uses, name)
    const text = JSON.stringify(job)
    assert.doesNotMatch(text, /universal-apple-darwin|ios:archive|ios:build|desktop -- build|secrets\./, name)
  }
  assert.match(JSON.stringify(ci.jobs.ios), /cargo check --locked --lib --target aarch64-apple-ios/)
  for (const platform of ['desktop', 'ios']) assert.equal(ci.jobs[platform].if, `needs.changes.outputs.${platform} == 'true'`)
})

test('macOS 常规测试和商店特性检查分开运行并隔离缓存', () => {
  const { strategy, steps } = workflows['ci.yml'].jobs.desktop
  assert.deepEqual(strategy.matrix.include.map(row => row.platform).sort(), ['macos-store-x64', 'macos-x64', 'windows-x64'])
  assert.match(steps.find(step => step.uses?.startsWith('Swatinem/rust-cache@')).with.key, /matrix\.platform/)
  const condition = command => steps.find(step => step.run?.includes(command)).if
  assert.equal(condition('cargo test --workspace --locked'), "matrix.platform != 'macos-store-x64'")
  assert.equal(condition('--features macos-app-store'), "matrix.platform == 'macos-store-x64'")
  assert.equal(condition('npm run test:icloud'), "matrix.platform == 'macos-x64'")
})

test('桌面 Release 只汇总本工作流的桌面包，不等待 TestFlight 或 IPA', () => {
  const publish = workflows['desktop.yml'].jobs.publish
  assert.equal(publish.needs, 'build')
  assert.doesNotMatch(JSON.stringify(publish), /ios-distribution|run-id|TestFlight/)
  assert.deepEqual(workflows['release-validation.yml'].on, { workflow_call: null })
  assert.ok(!workflows['release.yml'] && !workflows['ios.yml'])
})

test('Android 只在版本校验后签名，与桌面产物同版发布且不覆盖已有文件', () => {
  const jobs = workflows['desktop.yml'].jobs
  const build = workflows['android.yml']
  assert.equal(jobs.android.needs, 'validate')
  assert.equal(jobs.android.uses, './.github/workflows/android.yml')
  assert.deepEqual(Object.keys(build.on).sort(), ['workflow_call', 'workflow_dispatch'])
  assert.doesNotMatch(JSON.stringify(build), /secrets\.|environment":|contents":"write/)
  const sign = jobs['sign-android']
  assert.equal(sign.needs, 'android')
  assert.equal(sign.environment, 'android-release')
  assert.equal(sign.if, "github.ref_type == 'tag'")
  assert.equal(sign.steps.filter(step => JSON.stringify(step).includes('secrets.')).length, 1)
  assert.match(JSON.stringify(sign), /python3 -I scripts\/sign-android.py/)
  assert.doesNotMatch(JSON.stringify(sign), /npm ci|gradlew|contents":"write/)
  const publish = jobs['publish-android']
  assert.deepEqual(publish.needs, ['publish', 'sign-android'])
  assert.equal(publish.permissions.contents, 'write')
  assert.match(JSON.stringify(publish), /sha256sum -c/)
  assert.match(JSON.stringify(publish), /gh release upload/)
  assert.doesNotMatch(JSON.stringify(publish), /secrets\.|--clobber|latest\.json/)
})

test('工作流的本地复用引用与 job 依赖均有效', () => {
  for (const [file, workflow] of Object.entries(workflows)) {
    for (const [name, job] of Object.entries(workflow.jobs)) {
      for (const dependency of job.needs ? [job.needs].flat() : []) assert.ok(workflow.jobs[dependency], `${file}/${name}: ${dependency}`)
      if (job.uses?.startsWith('./.github/workflows/')) {
        const called = workflows[job.uses.split('/').at(-1)]
        assert.ok(called?.on && 'workflow_call' in called.on, `${file}/${name}: ${job.uses}`)
      }
    }
  }
})


test('Apple 渠道在签名前写入迁移后的稳定构建号，发布凭据始终清理', () => {
  for (const [file, name] of [['ios-testflight.yml', 'release'], ['macos-testflight.yml', 'build']]) {
    const job = workflows[file].jobs[name]
    assert.equal(job.needs, 'validate')
    const numbering = job.steps.findIndex(step => step.run === 'node scripts/apple-build-number.mjs >> "$GITHUB_ENV"')
    const signing = job.steps.findIndex(step => step.run?.includes(' setup'))
    assert.ok(numbering >= 0 && signing > numbering, file)
    assert.ok(job.steps.some(step => step.if === 'always()' && step.run?.endsWith(' cleanup')), file)
    assert.doesNotMatch(JSON.stringify(job.env ?? {}), /MOTION_BUILD_NUMBER/)
  }
})

test('官网与应用构建隔离，日常前端检查覆盖四种分发模式', () => {
  const ci = workflows['ci.yml']
  assert.equal(ci.jobs.frontend.if, "needs.changes.outputs.frontend == 'true'")
  assert.ok(ci.jobs.changes.steps.some(step => step.run === 'node --test scripts/ci-changes.test.mjs'))
  const commands = ci.jobs.frontend.steps.map(step => step.run ?? '').join('\n')
  for (const mode of ['ios', 'android', 'macos-store']) assert.ok(commands.includes(`--mode ${mode}`), mode)
  const pages = workflows['pages.yml']
  assert.equal(pages.jobs.deploy.needs, 'build')
  assert.match(pages.jobs.deploy.if, /github.event_name != 'pull_request'/)
  assert.match(pages.jobs.deploy.if, /refs\/heads\/master/)
  assert.doesNotMatch(JSON.stringify(pages), /npm ci|cargo |secrets\.|android:build|ios:archive/)
  const validation = JSON.stringify(workflows['release-validation.yml'])
  for (const command of ['node scripts/check-release-notes.mjs', 'python3 site/build.py', 'python3 site/check.py']) {
    assert.ok(validation.includes(command), command)
  }
})
