# Jhalki: plan

Status: steps 1 (server), 2 (first app screens), 3 (video), 4 (publisher), 5 (admin screens), 6 (Razorpay, paywall, earnings) and 7 (push, account deletion, reports, blocking) are built and tested in a browser preview on this PC. Razorpay and push were tested with stand-ins, not with the real services yet. Video runs on this PC; AWS is not set up. Not yet run on a phone. Next: step 8, Play Billing and the store release. Items marked **(assumed)** were not decided by you; change any of them.

## Decided

| Topic | Decision |
|---|---|
| App | React Native, simple Hotstar-like dark UI |
| Roles | User (watch only), Publisher (watch + upload), Admin (everything) |
| Content | Movie = one vertical reel, up to 60 seconds. Web series = many such reels played in order |
| Login | Sign in with Google, one active session per Google account. No phone OTP |
| Publisher check | Applicant submits the Instagram page or YouTube channel they own; admin accepts or rejects |
| Review | Admin approves every title before it is public; admin can unpublish or ban later |
| Money | Subscription, with a share paid to publishers |
| Video | AWS Mumbai: S3, ffmpeg conversion, CloudFront |
| Notifications | Sent at each step, listed below |

## Assumed

- **Payments (assumed):** Razorpay first, behind a switch. Play Billing and the choice screen are added before the Play Store release.
- **One session (assumed):** a new login signs out the old phone. Blocking the new login would lock out anyone who loses a phone.
- **Admin panel (assumed):** screens inside the same app, visible only to admins. The server checks the role on every request.
- **Publisher proof (assumed):** the app gives a one-time code to put in the Instagram bio or YouTube description. Admin opens the page and checks the code. A link alone proves nothing.
- **Prices (assumed):** a monthly and a yearly plan, set by an admin. The sample data uses ₹99 and ₹799. A new price applies to new subscribers; people who already have a plan keep theirs.
- **Publisher share (assumed):** 50%, changed by an admin. Each viewer's own money, after Razorpay's fee and refunds, is split among the publishers that viewer watched, by time. One shared pool would let a publisher buy a single plan, play their own videos all day, and take most of what others paid. Money from viewers who watched nothing stays with the app.
- **Payouts (assumed):** a month's amounts are fixed when it ends (Indian time). The admin sends the money by bank or UPI and marks it paid with the bank reference. The app itself never sends money.
- **Failed renewal (assumed):** viewers keep watching for 3 days while Razorpay retries.
- **Cancelling (assumed):** no more charges, and watching goes on until the paid time ends. Refunds are made in Razorpay's dashboard. A full refund ends the plan.
- **Banned viewers (assumed):** a ban also ends their plan, so they are not charged again. Any refund is decided by you.
- **Timeline previews (assumed):** 5 preview pictures per second while dragging, so up to 300 per reel. Dragging looks close to frame by frame and the download stays small.
- **Seasons (assumed):** optional. A series starts with one season, and the season picker appears only when there are two or more.
- **Player (assumed):** full-screen vertical. The next episode plays by itself; swipe up for next, down for previous.
- **Upload check (assumed):** the server measures each file and refuses anything over 60 seconds or not vertical (9:16).
- **Deleting an account (assumed):** it happens at once and cannot be undone. A running plan ends without a refund. What is kept is listed under "Account deletion" below.
- **Blocking (assumed):** a viewer who blocks a publisher no longer sees any of their titles or news. The publisher is not told.
- **Reports (assumed):** an admin gets one message per reported title or publisher, however many people report it, until it is handled. Child safety reports come first. The person who reported it gets the answer in the inbox.
- **Free episodes (assumed):** the publisher marks which episodes are free. The paywall appears at the first locked one.
- **Copy protection (assumed):** expiring signed links and blocked screen recording in version 1. Full DRM comes later.
- **App name (decided):** Jhalki (झलकी), a glimpse or a short skit. The Android ID is `com.jhalki.app` and can never change after the first Play Store upload. Still to do before then: a trademark check, and registering jhalki.in or jhalki.app. jhalki.com belongs to somebody else.
- **Stack (assumed):** Expo app (development build, because native Google Sign-In does not run in Expo Go), Node.js + TypeScript server, PostgreSQL.

## Look

Follows the design in `minute-all.html`: near-black pages, slate header bars, violet pills, 3:4 covers, titles in capitals set in Anton (free to ship, close to the Impact in the design), lists with thin lines instead of boxes. Colours and sizes live in `app/src/lib/theme.ts`, icons in `app/src/components/Icon.tsx`.

## Screens

- **Viewer:** Google login, home (banner + rows), search, title page with episode list, vertical player, watchlist, continue watching, plans, notifications, profile, delete account.
- **Publisher:** apply, application status, my titles, create movie or series, add and reorder episodes, upload progress, review result, earnings.
- **Admin:** overview, publisher requests, title review queue, all titles (unpublish/ban), users (role/ban), reports, plans, payouts.

## Payments, how it works

1. The app asks our server for a plan. The server creates a Razorpay subscription and opens our payment page, which shows Razorpay Checkout. This works the same on every phone and needs no Razorpay code inside the app.
2. After paying, our server asks Razorpay what was paid and opens the episodes. It never takes the phone's word for it.
3. Razorpay reports renewals, failures and refunds to `/webhooks/razorpay`. Each report only makes our server ask Razorpay again, so late, repeated or lost reports do no harm. An hourly check catches anything missed.

Without keys, the local server uses practice payments, so everything can be tried. A release server without keys sells nothing.

To connect Razorpay (test mode first):

1. Create a Razorpay account and ask for **Subscriptions** to be enabled if it is not in the dashboard.
2. Create test keys under Account & Settings > API Keys. Put them in `server/.env` as `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`.
3. Buy a plan with a Razorpay test card.
4. When the server has a public address, add a webhook to `https://YOUR-SERVER/webhooks/razorpay` with all `subscription.*` events and `refund.processed`. Put its secret in `RAZORPAY_WEBHOOK_SECRET`. Razorpay cannot reach a server on this PC, so until then renewals and refunds are noticed by the hourly check or when the viewer opens their plan.

Practice payments are cleared when test keys are added, and test payments when live keys are added.

## Account deletion

In the app: Profile > Settings > Delete account. Without the app: `https://YOUR-SERVER/delete-account`. Play Console asks for that web link in the Data safety form.

| Kept | Until |
|---|---|
| Payment date, amount and Razorpay number, without a name | Kept, for accounts and taxes |
| How long a paying viewer watched each publisher this month, without a name | The month ends and the publishers have their share |
| A publisher's payment details and the amount owed | The payout is marked paid |
| The Google account number of a banned person | Kept, so that the ban stays |

The privacy policy (step 8) must say the same. Titles, videos and covers are deleted at once. If a file or Razorpay cannot be reached at that moment, the server tries again every hour.

## Push, how to switch it on

Without this setup the app works and only the inbox is used. Free, apart from the Play developer account.

1. Make a free Expo account. In the `app` folder run `npx eas-cli init`. It writes the project ID into `app.json`.
2. Make a Firebase project and add an Android app with the package name `com.jhalki.app`. Download `google-services.json` into `app`, and add `"googleServicesFile": "./google-services.json"` under `android` in `app/app.json`.
3. In Firebase, create a service account key and upload it to Expo as the **FCM V1** key (expo.dev > the project > Credentials). Never put this key in the app.
4. Make a development build and install it on a phone. Push does not work in Expo Go on Android or in the browser.

Our server sends through Expo's free push service. It retries for a day when Expo cannot be reached, and forgets phones that removed the app. `EXPO_ACCESS_TOKEN` in `server/.env` is only needed if you turn on enhanced push security at Expo.

## Notifications

Everything is saved in an in-app inbox. "Push" also shows on the phone. No SMS is sent.

| Step | Who | Message | Push |
|---|---|---|---|
| Login on another phone | User | You were signed out because your account logged in elsewhere | Yes |
| Publisher request sent | Admins | New publisher request | Yes |
| Publisher accepted / rejected | Applicant | You can now upload / reason for rejection | Yes |
| Role changed | User | Your role is now ... | Yes |
| Upload received | Publisher | Upload finished, converting | No |
| Conversion ready / failed | Publisher | Ready to submit / failed, try again | Yes |
| Title submitted | Admins | New title waiting for review | Yes |
| Title approved / rejected | Publisher | Live now / reason for rejection | Yes |
| Title unpublished, removed or restored | Publisher | What happened, with the reason | Yes |
| New episode live | Users with the series in their watchlist | New episode of ... | Yes, can be turned off |
| Title reported | Admins | New report | Yes |
| Report handled | Reporter | We reviewed your report | No |
| Payment success / failed | User | Plan active until ... / payment failed | Yes |
| Cancelled plan ends in 3 days | User | You can watch until ... | Yes |
| Yearly plan renews in 3 days | User | It renews for ..., cancel before then | Yes |
| Plan ended / stopped after failed payments | User | Choose a plan to keep watching | Yes |
| Refund done | User | Refund on its way | Yes |
| Month closed | Publisher and admins | You earned ... / ... to pay publishers | Yes |
| Payout marked paid | Publisher | Sent to you, with the bank reference | Yes |
| Payment details changed | Publisher | Earnings now go to ... | Yes |
| Account banned | User | Account blocked, with appeal contact | No, shown at login |

Rules:
- Ask for notification permission after login, not on first open.
- Sending goes through a queue with retries, so a failed push never blocks an approval or payment.
- Each event has a unique key, so a repeated payment message never notifies twice.
- New-episode messages have their own off switch, in Settings. There are no offer messages.

## Google Play rules to meet

- Done: report button on titles, publishers and in the player; block a publisher; terms accepted before upload.
- Done: delete account inside the app and from a web page. Still to do: the privacy policy, which must state what is kept.
- Digital subscriptions follow the Play payments rules (see Payments above).
- Age rating on every title, and no sexual content.
- New personal developer accounts need 12 testers for 14 continuous days before release.
- Still to check: current target Android version.
- Still to check with a lawyer: India's IT Rules for streaming services (age ratings, grievance officer), GST, and tax on publisher payouts.

## Build order

1. Server: login, single session, roles, database, notification inbox.
2. App: login, home, title page, search.
3. Video: upload, 60-second and vertical check, conversion, swipe player, timeline previews. Tested on this PC first, then AWS.
4. Publisher: application, movies, series, seasons, episodes, review.
5. Admin screens.
6. Razorpay plans, paywall, watch-time tracking, publisher earnings.
7. Push notifications, account deletion, reports, blocking.
8. Play Billing, choice screen, privacy policy, publisher terms, app icon, store release.

## Needed from you, later

- Before step 3 on AWS: approval of the monthly cost.
- Now: Razorpay test keys, put into the server's `.env` by you (see Payments, how it works).
- Before selling: your prices and the publisher share, set under Admin desk > Money.
- Before the first login test on a phone: a Google Cloud project with sign-in set up (see Google Sign-In setup), and a free Expo account for the test build.
- Before push works on a phone: the setup in "Push, how to switch it on".
- Before release: a support email address, put into `server/.env` as `SUPPORT_EMAIL`. Banned people and the deletion page point to it.
- Before step 8: Google Play developer account and payments profile.

## Google Play Billing setup

From Google's help and developer pages, read 2026-12-23.

1. Create a Google Play developer account.
2. Create a payments profile at pay.google.com and link it to that account.
3. We add Play Billing Library 9 to the app. (Version 7's deadline for new apps was 31 Aug 2026.)
4. Upload a build containing it to the internal test track. Play Console turns on billing features only after this.
5. In Play Console, create the subscription and its monthly and yearly base plans.
6. Give our server Play Developer API access, with the "View financial data" permission, so it can verify purchases.
7. In Google Cloud, create a Pub/Sub topic and subscription, and let `google-play-developer-notifications@system.gserviceaccount.com` publish to it. Enter the topic in Play Console under Monetize with Play > Monetization setup. This tells our server about renewals, cancellations and refunds.
8. Add license testers and test a purchase. (Exact steps not checked yet.)

### Adding Razorpay beside it (India)

1. Play Console > Manage account > Play apps settings > Monetization settings > Alternative billing: accept the terms and finish onboarding.
2. We integrate the alternative billing APIs. Google supplies the choice screens.
3. Opt the app in, then add payment logos and the subscription management link.
4. Our server reports every Razorpay payment from India to Google within 24 hours.
5. You certify PCI DSS compliance and give users a way to report fraudulent payments.

Fee: Google's normal service fee, minus 4%, on Razorpay payments. Google says 99% of developers qualify for 15% or less, so expect about 11% plus Razorpay's own fee. Your actual rate is not confirmed.

## Google Sign-In setup

How it works: the app gets a signed proof from Google and passes it to our server. The server verifies it, ends any older session for that account, and starts a new one.

1. Create a Google Cloud project and fill in the sign-in consent screen.
2. Create a **Web** client ID. The server checks sign-ins against it (`GOOGLE_WEB_CLIENT_ID`).
3. Create an **Android** client ID with the app's package name and SHA-1 fingerprint. Add another for the Play Store signing key before release.
4. When the server has a public address, add it to the Web client under **Authorised JavaScript origins**. The Google button on the account deletion page needs it.

- No cost per login.
- One person with several Google accounts can have several app accounts. Subscriptions belong to one account, so this does not let people share a plan.
- Publishers give a contact phone number when they apply. It is not verified by OTP.
