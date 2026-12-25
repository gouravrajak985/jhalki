# Jhalki

A streaming app for vertical movies and web series, up to 60 seconds a video. React Native app and Node server.

See [PLAN.md](PLAN.md) for decisions and build order.

First time on a computer (Node 26):

    npm --prefix server ci
    npm --prefix app ci

Run each in its own terminal:

    npm --prefix server run dev:sample    # server with sample titles and test logins, port 4000
    npm --prefix app run web              # app preview at http://localhost:8081

Sign in with any email. `admin@test.dev` is an admin (open "Admin desk" on Profile) and `publisher@test.dev` is a publisher (open "My titles" on Profile).

Plans use practice payments until Razorpay keys are in `server/.env`. No money moves. See "Payments, how it works" in PLAN.md.

Push notifications need a phone and some setup. See "Push, how to switch it on" in PLAN.md. The web page for deleting an account is http://localhost:4000/delete-account.

Tests: `npm --prefix server test`. Type checks: `npm --prefix server run typecheck` and `npm --prefix app run typecheck`. Lint: `npm --prefix app run lint`.

Google Sign-In needs a development build on a phone; see `.env.example` in `server` and `app`.
