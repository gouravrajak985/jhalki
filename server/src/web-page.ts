export const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
/** Safe inside a script tag. */
export const json = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c')

/** Every page outside the app. */
export const shell = (body: string) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Jhalki</title>
<style>
  :root { color-scheme: dark }
  * { box-sizing: border-box }
  body { margin: 0; min-height: 100dvh; background: #08080B; color: #fff; font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; display: flex; justify-content: center }
  main { width: 100%; max-width: 420px; padding: 28px 18px 36px; display: flex; flex-direction: column; gap: 18px }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 20px; letter-spacing: -.5px; margin-bottom: 26px }
  .mark { width: 36px; height: 36px; border-radius: 11px; display: grid; place-items: center; font-weight: 800; background: linear-gradient(115deg, #F3EBFF, #5948EB 50%, #689EFF) }
  h1 { margin: 0; font: 400 44px/1.1 Impact, "Anton", "Roboto Condensed", "Arial Narrow", sans-serif; text-transform: uppercase }
  p { margin: 0; color: #E0E0E6 }
  h2 { margin: 12px 0 0; font-size: 18px; letter-spacing: -.4px }
  ul { margin: 0; padding-left: 20px; color: #E0E0E6; display: flex; flex-direction: column; gap: 6px }
  a { color: #A49AFF }
  small { color: #B9B9C6; font-size: 13.5px }
  .test { border-left: 3px solid #F3BD5B; padding-left: 14px; color: #F3BD5B; font-weight: 600 }
  button, a.button { display: flex; align-items: center; justify-content: center; width: 100%; min-height: 50px; border-radius: 50px; border: 1px solid #5649F2; background: #5649F2; color: #fff; font: 600 16px system-ui, sans-serif; text-decoration: none; cursor: pointer }
  .ghost { background: rgba(255,255,255,.07) !important; border-color: rgba(255,255,255,.31) !important }
  .danger { background: rgba(255,255,255,.07); border-color: rgba(255,129,120,.55); color: #FF8178 }
  .bad { color: #FF8178 }
  input { width: 100%; min-height: 50px; border-radius: 15px; border: 1px solid rgba(255,255,255,.13); background: #202027; color: #fff; font: 16px system-ui, sans-serif; padding: 0 14px }
  button:disabled { opacity: .5; cursor: default }
  button:focus-visible, a:focus-visible { outline: 3px solid #A49AFF; outline-offset: 2px }
  .stack { display: flex; flex-direction: column; gap: 10px; margin-top: 8px }
  [hidden] { display: none !important }
</style>
</head>
<body><main><div class="brand"><span class="mark" aria-hidden="true">J</span>Jhalki</div>${body}</main></body>
</html>`
