import { escape, json, shell } from './web-page.ts'

/** Deletes an account without the app. The app or developer name must match the store listing. */
export function deletePage(o: { googleClientId?: string; testLogin: boolean; supportEmail?: string }) {
  const google = !o.testLogin && o.googleClientId
  const mail = o.supportEmail ? `<a href="mailto:${escape(o.supportEmail)}">${escape(o.supportEmail)}</a>` : ''
  return shell(`<h1>Delete your account</h1>
<div id="start" class="stack">
  <p>This deletes your Jhalki account and its data. It cannot be undone.</p>
  ${google ? '<p>Sign in with the Google account you use in the app. You will see what is deleted before anything happens.</p><div id="google"></div>' : ''}
  ${o.testLogin ? '<label for="email">Test login, on this computer only</label><input id="email" type="email" value="viewer@test.dev"><button id="test" type="button">Continue</button>' : ''}
  ${!google && !o.testLogin ? `<p>${mail ? `Write to ${mail} from the address you sign in with.` : 'Open the app, then go to Profile, Settings, Delete account.'}</p>` : ''}
</div>
<div id="review" class="stack" hidden>
  <p id="who"></p>
  <ul id="loses"></ul>
  <button id="confirm" class="danger" type="button">Delete this account</button>
  <button id="keep" class="ghost" type="button">Keep it</button>
</div>
<p id="message" role="status"></p>
<h2>What is deleted</h2>
<ul>
  <li>Your name, email address and photo.</li>
  <li>Your watchlist, watch history, notifications and blocked publishers, and your name on anything you reported.</li>
  <li>Your plan. It ends at once and is not charged again.</li>
  <li>If you publish: your titles, videos, covers, publisher request and phone number.</li>
</ul>
<h2>What is kept, and for how long</h2>
<ul>
  <li>Payment records: date, amount and Razorpay's payment number, without your name. We need them for our accounts and taxes.</li>
  <li>If you had a plan this month: how long you watched each publisher, without your name, until the month ends and they get their share.</li>
  <li>If we owe you earnings: your payment details, until you are paid.</li>
  <li>If your account was blocked: your Google account's number, so that the block stays.</li>
</ul>
${mail ? `<p>Questions? Write to ${mail}.</p>` : ''}
<small>You can also do this in the app: Profile, Settings, Delete account.</small>
${google ? '<script src="https://accounts.google.com/gsi/client" async onload="ready()"></script>' : ''}
<script>
const $ = (id) => document.getElementById(id)
const say = (text, bad) => { $('message').textContent = text; $('message').className = bad ? 'bad' : '' }
const money = (paise) => '\\u20b9' + (paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })
let idToken
async function post(path) {
  const res = await fetch('/delete-account/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idToken }) })
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || 'Something went wrong. Please try again.')
  return res.status === 204 ? null : res.json()
}
async function look(token) {
  idToken = token
  say('')
  try {
    const a = await post('look')
    $('who').textContent = 'You are about to delete ' + a.email + '.'
    const loses = []
    if (a.paidUntil) loses.push('Your plan is paid until ' + new Date(a.paidUntil).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) + '. You lose the time that is left, and it is not refunded.')
    if (a.titles) loses.push(a.titles === 1 ? 'Your title is deleted for everyone.' : 'Your ' + a.titles + ' titles are deleted for everyone.')
    if (a.owed) loses.push(a.payable
      ? 'We owe you about ' + money(a.owed) + '. We will still send it to the payment details you gave us.'
      : 'We owe you about ' + money(a.owed) + ', but we do not know where to send it. If you delete now, you give it up. To keep it, first add your payment details in the app under Earnings.')
    $('loses').replaceChildren(...loses.map((text) => Object.assign(document.createElement('li'), { textContent: text })))
    $('start').hidden = true
    $('review').hidden = false
    $('confirm').focus()
  } catch (err) { say(err.message, true) }
}
$('keep').onclick = () => { idToken = null; $('review').hidden = true; $('start').hidden = false; say('Nothing was deleted.') }
$('confirm').onclick = async () => {
  $('confirm').disabled = $('keep').disabled = true
  say('Deleting...')
  try {
    await post('confirm')
    $('review').hidden = true
    say('Your account is deleted.')
  } catch (err) {
    $('confirm').disabled = $('keep').disabled = false
    say(err.message, true)
  }
}
if ($('test')) $('test').onclick = () => look('dev:' + $('email').value.trim())
function ready() {
  google.accounts.id.initialize({ client_id: ${json(o.googleClientId ?? '')}, callback: (r) => look(r.credential) })
  google.accounts.id.renderButton($('google'), { theme: 'filled_black', size: 'large', text: 'continue_with', shape: 'pill' })
}
</script>`)
}
