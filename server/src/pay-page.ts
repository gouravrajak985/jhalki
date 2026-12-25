import { rupees, type Period } from './billing.ts'
import { escape, json, shell } from './web-page.ts'

export const closedPage = (back: string) =>
  shell(`<h1>This page has closed</h1>
<p>It was already used, or it was open for too long. If you paid, your plan starts by itself.</p>
<div class="stack"><a class="button" href="${escape(back)}">Back to the app</a></div>`)

/** Opens Razorpay Checkout. With `fake`, buttons take its place and no money is involved. */
export function payPage(o: { id: string; keyId: string; razorpayId: string; period: Period; amount: number; name: string; email: string; back: string; test: boolean; fake: boolean }) {
  const every = o.period === 'yearly' ? 'year' : 'month'
  return shell(`<h1>${rupees(o.amount)} a ${every}</h1>
<p>Renews every ${every} until you cancel. You can cancel at any time in the app.</p>
${o.test ? `<p class="test">${o.fake ? 'Practice payment. Razorpay is not connected yet, so no money moves.' : 'Test mode. No real money moves.'}</p>` : ''}
<p id="message" role="status"></p>
<div class="stack">
  <button id="pay" type="button">Pay ${rupees(o.amount)}</button>
  ${o.fake ? '<button id="fail" class="ghost" type="button">Pretend it failed</button>' : ''}
  <a id="back" class="button ghost" href="${escape(o.back)}">Back to the app</a>
</div>
<small>${escape(o.email)}</small>
${o.fake ? '' : '<script src="https://checkout.razorpay.com/v1/checkout.js"></script>'}
<script>
const o = ${json({ id: o.id, key: o.keyId, subscription: o.razorpayId, name: o.name, email: o.email, every, back: o.back, fake: o.fake })}
const pay = document.getElementById('pay'), back = document.getElementById('back'), message = document.getElementById('message')
const say = (text) => { message.textContent = text }
async function post(path, body) {
  const res = await fetch('/pay/' + o.id + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || 'Something went wrong.')
  return res.status === 204 ? null : res.json()
}
async function done(result) {
  pay.disabled = true
  say('Checking your payment...')
  try {
    await post('/paid', { paymentId: result.razorpay_payment_id, signature: result.razorpay_signature })
    say('Payment received. You can go back to the app.')
  } catch {
    say('We could not check your payment here. If you paid, your plan starts by itself in a few minutes.')
  }
  pay.hidden = true
  document.getElementById('fail')?.remove()
  back.className = 'button'
  location.href = o.back
}
function open() {
  say('')
  if (o.fake) return post('/practice', {}).then(done, (err) => say(err.message))
  if (!window.Razorpay) return say('Razorpay could not be loaded. Check your internet, then open this page again.')
  new Razorpay({
    key: o.key,
    subscription_id: o.subscription,
    name: 'Jhalki',
    description: 'Every ' + o.every,
    prefill: { name: o.name, email: o.email },
    theme: { color: '#5649F2', backdrop_color: '#08080B' },
    handler: done,
    modal: { ondismiss: () => say('Nothing was paid.') },
  }).open()
}
pay.onclick = open
const fail = document.getElementById('fail')
if (fail) fail.onclick = () => say('Payment failed. Nothing was paid. Try again.')
if (!o.fake) open()
</script>`)
}
