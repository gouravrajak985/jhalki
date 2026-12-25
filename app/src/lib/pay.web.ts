/** Browser preview: the payment page takes the place of the app, then returns to it. */
export async function openPayPage(url: string) {
  window.location.href = `${url}?back=${encodeURIComponent(`${window.location.origin}/plan`)}`
}
