// macOS 的团队前缀组由系统验证，无需在公开配置里写具体团队，也不共用另一渠道的沙盒路径。
export function sharedAppGroup(team, bundle) {
  if (!/^[A-Z0-9]{10}$/.test(team ?? '') || !/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(bundle ?? '')) {
    throw new Error('共享资料库需要有效的签名团队和应用标识。')
  }
  return `${team}.${bundle}.library`
}
