// 由 AGP 同时处理 APK 压缩及安装时的原生库解压，避免手动改写 APK。
export function configureApkPackaging(source) {
  const setting = 'jniLibs.useLegacyPackaging = true'
  if (source.includes(setting)) return source
  if (/\buseLegacyPackaging\s*=/.test(source) || !/^android\s*\{/m.test(source)) {
    throw new Error('Unexpected Android packaging configuration in app/build.gradle.kts')
  }
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  return source.replace(/^android\s*\{/m, `$&${newline}    packaging { ${setting} }`)
}
