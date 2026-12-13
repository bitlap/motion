import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appleBuildNumber } from './apple-build-number.mjs'

test('独立 TestFlight 构建号高于旧统一渠道计数，重跑保持不变且换位后递增', () => {
  const versions = [1, 2, 99, 100, 9999, 10000, 89999999].map(appleBuildNumber)
  assert.equal(versions[0], '1000.0.1')
  assert.equal(appleBuildNumber(1), versions[0])
  const tuple = value => value.split('.').map(Number)
  const order = value => tuple(value).reduce((total, part) => total * 100 + part, 0)
  assert.ok(order(versions[0]) > order('6'))
  for (let i = 1; i < versions.length; i++) assert.ok(order(versions[i]) > order(versions[i - 1]))
  for (const version of versions) {
    assert.match(version, /^[1-9]\d{0,3}\.\d{1,2}\.\d{1,2}$/)
  }
})

test('缺失、非法或用尽的计数器不能生成可上传构建号', () => {
  for (const value of [undefined, '', 0, -1, '1.1', 'NaN', 90000000]) assert.throws(() => appleBuildNumber(value))
})
