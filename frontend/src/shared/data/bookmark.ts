export function bookmarkLink(text: string) {
  const match = /^\[([^\n]+)\]\((https?:\/\/\S+)\)$/i.exec(text.trim())
  const href = match?.[2] ?? text.trim()
  if (!/^https?:\/\/\S+$/i.test(href)) return
  try {
    const url = new URL(href)
    if (!url.username && !url.password) return { url, title: match?.[1] || url.hostname }
  } catch { return }
}
