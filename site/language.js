// 在首屏渲染前决定语言。只在首页自动跳转，直接打开英文链接不改变偏好。
(() => {
  const key = 'motion-site-language'
  const current = document.documentElement.lang

  function preferredLanguage() {
    try {
      const saved = localStorage.getItem(key)
      if (saved === 'zh-CN' || saved === 'en') return saved
    } catch { /* 禁用存储时仍可按浏览器语言访问。 */ }

    const languages = navigator.languages?.length ? navigator.languages : [navigator.language]
    for (const tag of languages) {
      const language = tag?.toLowerCase().split(/[-_]/)[0]
      if (language === 'zh') return 'zh-CN'
      if (language === 'en') return 'en'
    }
    return 'en'
  }

  const explicitChinese = new URLSearchParams(location.search).get('lang') === 'zh-CN'
  if (current === 'zh-CN' && !explicitChinese && preferredLanguage() === 'en') {
    location.replace('./en/' + location.search + location.hash)
    return
  }

  document.addEventListener('click', event => {
    const link = event.target.closest('.languages a[hreflang]')
    if (!link) return
    const language = link.hreflang
    const target = new URL(link.href)
    target.search = location.search
    target.hash = location.hash
    target.searchParams.delete('lang')
    try {
      localStorage.setItem(key, language)
    } catch {
      // 无法保存时用显式中文链接，防止浏览器偏好英文时立即跳回。
      if (language === 'zh-CN') target.searchParams.set('lang', language)
    }
    link.href = target.href
  })
})()
