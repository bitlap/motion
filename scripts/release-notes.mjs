// 旧标签重跑沿用当时的平台范围；Android 自 1.0.6 起成为正式签名发布渠道。
export function validateReleaseNotes(version, source) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('发布版本必须为 X.Y.Z。')
  const [major, minor, patch] = version.split('.').map(Number)
  const platforms = ['macOS', 'Windows', 'iOS']
  if (major > 1 || (major === 1 && (minor > 0 || patch >= 6))) platforms.push('Android')
  const notes = source.replace(/\r\n/g, '\n')
  // 精确解析二级章节，拒绝空段、重复平台与仅在正文提及平台的伪覆盖。
  const headings = [...notes.matchAll(/^## ([^\n]+)\n/gm)]
  const sections = headings.map((heading, index) => ({
    name: heading[1].trim(),
    body: notes.slice(heading.index + heading[0].length, headings[index + 1]?.index ?? notes.length).trim(),
  }))
  for (const platform of platforms) {
    const matches = sections.filter(section => section.name === platform)
    if (matches.length !== 1 || !matches[0].body) throw new Error(`发布说明必须包含唯一且非空的 ${platform} 章节。`)
  }
  return platforms
}
