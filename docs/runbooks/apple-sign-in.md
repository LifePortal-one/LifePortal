# Sign in with Apple: turning it on (LP-139)

The code is in place and stays hidden until these are set. Everything here needs the paid Apple
Developer Program membership.

## 1. The app (Xcode)

Done in the repository: the team is SV43ML6496 and `App.entitlements` carries
`com.apple.developer.applesignin`. With automatic signing, Xcode turns the capability on for the
App ID `one.lifeportal.app` the first time it builds for a device; if it asks, let it.

## 2. A key for the server

1. developer.apple.com → Certificates, IDs & Profiles → **Keys** → **+**.
2. Name it "LifePortal Sign in with Apple", tick **Sign in with Apple**, **Configure** → primary App
   ID `one.lifeportal.app`. Save, then **Download** the `.p8` file (only once).
3. On Render (the API's environment), set:
   - `APPLE_TEAM_ID`: the 10-character team id (top right of the developer site).
   - `APPLE_KEY_ID`: the key's 10-character id.
   - `APPLE_PRIVATE_KEY`: the whole `.p8` file, `BEGIN` and `END` lines included.

   Never paste the key into a chat or commit it.

The iPhone app's button appears once these are set (`GET /auth/capabilities` → `apple.native`).

## 2b. Apple's notices (do this once)

developer.apple.com → Identifiers → `one.lifeportal.app` → Sign in with Apple → **Edit** →
Server-to-Server Notification Endpoint:
`https://api.lifeportal.one/api/auth/apple/notifications`. Apple then tells us when someone
stops using Sign in with Apple for LifePortal, deletes their Apple account, or turns Hide My Email
forwarding off or on (`docs/modules/auth-and-dashboard.md`, "Apple's notices").

## 3. The website and the Android app (optional)

1. **Identifiers** → **+** → **Services IDs**: description "LifePortal web", identifier
   `one.lifeportal.web`. Enable **Sign in with Apple** → **Configure**: primary App ID
   `one.lifeportal.app`, domain `api.lifeportal.one` (the API's host), return URL
   `https://api.lifeportal.one/api/auth/apple/callback`.
2. On Render: `APPLE_SERVICES_ID=one.lifeportal.web`. `API_PUBLIC_URL` and `WEB_BASE_URL` must be
   set already (Google uses them too).

## 4. Hide My Email

Apple forwards mail to a relay address only from registered senders. **Services** → **Sign in
with Apple for Email Communication** → **Configure**: add the domain `lifeportal.one` and the
sending address (the `from` of `MAIL_FROM`), then pass Apple's SPF check (the domain's SPF record
must include Resend's). Until then, sign-up codes and password resets do not reach people who hid
their email.

## Checking

- Sign up on an iPhone with Apple, choosing Hide My Email: the account's email is
  `…@privaterelay.appleid.com`, and a password reset email arrives.
- Delete that account: Settings → Apple ID → Sign-In & Security → Sign in with Apple no longer
  lists LifePortal.
