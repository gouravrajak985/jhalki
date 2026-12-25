/** Turns what the user typed into one clean page address, or null when it is not a page of its own. */
export function cleanPageUrl(platform: 'instagram' | 'youtube', input: string): string | null {
  let text = input.trim()
  if (/^@?[\w.-]+$/.test(text) && !/\.(com|be)$/i.test(text)) text = `/${text}`
  else {
    if (!/^https?:\/\//i.test(text)) text = `https://${text}`
    let url: URL
    try {
      url = new URL(text)
    } catch {
      return null
    }
    const host = url.hostname.toLowerCase().replace(/^(www|m)\./, '')
    if (host !== `${platform}.com`) return null
    text = url.pathname
  }
  const [first = '', second = ''] = text.split('/').filter(Boolean)

  if (platform === 'instagram') {
    const name = first.replace(/^@/, '').toLowerCase()
    // These are posts and app sections, not someone's page.
    if (['p', 'reel', 'reels', 'stories', 'explore', 'tv', 'accounts', 'share'].includes(name)) return null
    return /^[a-z0-9._]{1,30}$/.test(name) ? `https://www.instagram.com/${name}/` : null
  }
  if (first === 'channel') return /^UC[\w-]{22}$/.test(second) ? `https://www.youtube.com/channel/${second}` : null
  if (first === 'c' || first === 'user') return /^[\w.-]{1,100}$/.test(second) ? `https://www.youtube.com/${first}/${second}` : null
  const isHandle = first.startsWith('@') || (!second && !input.includes('/'))
  const handle = first.replace(/^@/, '')
  return isHandle && /^[\w.-]{3,30}$/.test(handle) ? `https://www.youtube.com/@${handle}` : null
}
