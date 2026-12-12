# AUTOPILOT INSTREGRAMER

## Release 0.10.9

- Replace the required external Vercel downloader API with a local yt-dlp bridge running on the bot host.
- Install yt-dlp in the isolated project Python environment; no public endpoint, API URL, or extra downloader environment variable is needed.
- Generate `.menu` from successfully loaded plugin manifests, with atomic command registration and collision checks.
- Fix Reel delivery to use the actual WhatsApp command context and avoid sending a misleading start message before the download succeeds.
- Enforce a private temporary directory, media-size cap, timeout, cooldown, no-cookie/no-login behavior, and cleanup after WhatsApp buffering.
- Classify IgFlare HTTP 429 responses as a global rate limit; improve local Python interpreter and malformed `.env` diagnostics.


**Current release: 0.10.9** — dynamic plugin-driven WhatsApp menu and local Instagram Reel downloads through yt-dlp.


WhatsApp self-bot for publishing Instagram feed images and Reels. Version 0.6.1 adds reproducible Python environment setup and interpreter detection for the Instagram bridge; version 0.6.0 introduced the persistent, owner-controlled publishing queue.

## Release 0.10.7

- Add IgFlare 0.1.0 as the first private-API provider candidate, with encrypted AES-256-GCM session persistence.
- Route saved-session discovery, login, image publishing and Reel publishing through a persistent provider orchestrator.
- Prefer the provider that last validated successfully on the next run; use IgFlare first when no successful provider is recorded.
- Add provider cooldowns, exponential backoff, rate-limit-wide pauses, and explicit manual recovery for security blocks.
- Prevent duplicate uploads after an uncertain publish result until the owner reconciles the post in Instagram.
- Require Node.js 22 or newer for IgFlare compatibility.

## Release 0.10.6

- Add owner-only `.igdownload <public-Reel-URL>` command.
- Run Reel downloads locally through the project's Python environment and yt-dlp; no Vercel deployment or public endpoint is required.
- Generate the WhatsApp command menu from successfully loaded plugin manifests.
- Keep downloading separate from Instagram publishing; the command never republishes media automatically.
- Do not pass Instagram passwords, cookies, or saved sessions to the downloader.

## Release 0.10.5

- Remove the supervisor filesystem lock directory, owner metadata, stale-lock detection, acquisition, and release lifecycle.
- Startup no longer fails because of a stale `data/runtime/supervisor.lock` left by an earlier process.
- The supervisor still manages its own worker lifecycle, graceful shutdown, orphan cleanup, crash recovery, and hot reload.
- Without a cross-process lock, starting multiple supervisor instances manually can create duplicate bot connections. Run only one `npm start` instance per project.

## Release 0.10.4

- Wait for the Baileys socket to become ready before sending command replies.
- Treat only a confirmed closed-socket race (including Baileys status 428) as a skipped reply, preventing a secondary message-handler error when the WhatsApp connection drops.
- Preserve normal error propagation for unrelated WhatsApp send failures.
- Instagram ClientNeedsUpgradeError after a CAA no-session result is not treated as proof of a wrong password or outdated local package. Do not repeat login attempts or rotate app profiles to work around it; review account prompts in the official Instagram app.

## Release 0.6.1

- Pin the maintained upstream `instagrapi` dependency to 3.2.26.
- Add `npm run setup:python` and `npm run check:python-deps`.
- Prefer the project `.venv` when the configured interpreter is the generic `python3` default.
- Return structured setup guidance when `instagrapi` or Pillow is missing instead of an uncaught import traceback.
- Add Termux-specific installation for native Pillow and Android dependency wheels.

## Stack

- Node.js 22+ — WhatsApp WebSocket, IgFlare and dynamic ESM plugins
- Baileys 7.1.1 — WhatsApp linked-device connection
- Python 3.11+ — Instagram client bridge
- instagrapi 3.2.26 — pinned upstream Instagram private/mobile API wrapper

## Important compatibility and account-risk notice

Baileys is an unofficial WhatsApp Web protocol library, not a WhatsApp-supported API. The WhatsApp Web protocol can change and cause authentication or connection failures.

instagrapi is an unofficial, reverse-engineered Instagram client, not an API endorsed by Meta. Instagram can change its private endpoints at any time. Automated login or publishing may trigger a checkpoint, 2FA, rate limits, temporary restrictions, or account logout. Use only accounts you own. Do not use this project for spam, scraping, mass engagement, or bypassing platform security controls.

Password login is performed locally on the machine running the bot. The Instagram password is read from .env, never embedded in source code, command-line arguments, WhatsApp messages, or Git commits. After a successful login, instagrapi stores a reusable session in data/private/instagram-session.json; protect that file like a password.

## Environment-file policy

- .env.example is the tracked template.
- A real .env is local configuration and must remain untracked.
- .gitignore ignores .env and .env.*, with an explicit exception for .env.example.
- git pull does not replace an ignored, untracked .env file.
- Never copy .env.example over an existing .env.

## Requirements

- Node.js 20+
- Python 3.11+
- pip
- Your own WhatsApp account
- Your own Instagram account

## Installation

```bash
git clone https://github.com/razzaqinspires/autopilot-instregramer.git
cd autopilot-instregramer
npm install --ignore-scripts --no-audit --no-fund --package-lock=false
npm run setup:python

# Create local config only if one does not already exist.
[ -f .env ] || cp .env.example .env
nvim .env
```

Set these values in .env:

```dotenv
OWNER_NUMBER=your_owner_whatsapp_number_in_international_digits
PAIRING_NUMBER=the_whatsapp_account_to_link_in_international_digits
WHATSAPP_AUTH_MODE=pairing
IG_USERNAME=your_own_instagram_username
IG_PASSWORD=your_instagram_password
IG_VERIFICATION_CODE=
IG_SESSION_FILE=./data/private/instagram-session.json
PYTHON_BIN=./.venv/bin/python
```

For an Indonesian number, use 62 plus the mobile number without the leading 0, spaces, or +. A number beginning 08... should be entered as 628.... OWNER_NUMBER and PAIRING_NUMBER must each resolve to 8–15 digits. OWNER_NUMBER and PAIRING_NUMBER may be different. Both numbers are authorized to run owner commands: OWNER_NUMBER is the external controller, while PAIRING_NUMBER is the WhatsApp account linked to the bot. Any other number is rejected. If both roles use one account, set both values to the same number. An empty PAIRING_NUMBER falls back to OWNER_NUMBER.

WHATSAPP_AUTH_MODE accepts:
- pairing — prints an 8-character phone-number pairing code (default).
- qr — prints a QR code in the terminal.

Never paste your Instagram password or verification code into this repository, GitHub Issues, or this chat.

## Start and pair WhatsApp

```bash
npm run check:all
npm start
```

For pairing-code mode, use the code printed in the terminal:

WhatsApp → Linked devices → Link a device → Link with phone number instead.

For QR mode, open WhatsApp → Linked devices → Link a device and scan the QR code displayed in the terminal.

The connection handler requests the pairing code after Baileys reports connection=connecting or provides a QR update. If the pairing-code request fails and a QR update is available, the bot prints the QR as a fallback. Baileys' connection guide documents these connection-update events as valid points to request a pairing code: https://github.com/WhiskeySockets/baileys.wiki-site/blob/main/docs/socket/connecting.md

If the bot reports loggedOut (usually HTTP status 401), WhatsApp rejected the saved local auth state. The bot deliberately stops reconnecting with that rejected state and does not delete it automatically. Preserve the old session as a backup before creating a new one.

Assuming SESSION_DIR=./session, run:

```bash
cd ~/autopilot-instregramer
mkdir -p data/private/session-backups
if [ -d session ]; then
  mv session "data/private/session-backups/session-$(date +%Y%m%d-%H%M%S)"
fi
npm start
```

If you configured another SESSION_DIR, move that exact directory instead. A fresh local pairing attempt cannot resolve an upstream WhatsApp protocol failure, an account restriction, or a server-side rate limit.

## How to send commands (important for self-bot mode)

This project pairs the owner's own WhatsApp account as the bot. Send commands to the account's own Message yourself / Pesan ke diri sendiri chat, not to another contact.

The message handler accepts commands from exactly two configured identities: OWNER_NUMBER (external owner/controller) and PAIRING_NUMBER (the linked bot account). Both are authorized in private chats and groups. Private outgoing commands marked fromMe=true are attributed to the linked account, and must target that account's own PN/LID self-chat. Incoming commands from OWNER_NUMBER are accepted when sent to the linked bot account. All other senders are rejected.

A message sent from the linked account to its own self-chat is marked fromMe=true on the linked device. The handler validates that destination against PAIRING_NUMBER, not OWNER_NUMBER, so the two configured roles can be different.

## Console logging v0.5.0

The console uses a compact colored application logger with timestamps and severity labels. Baileys' internal Pino protocol output is silenced separately so it does not flood the terminal. Application logs remain active.

Only messages recognized as commands are logged; ordinary text and media-only messages are not logged. Private command logs show the sender display name and resolved phone number. Group command logs show the group subject, cropped group ID (the portion before the @ suffix), sender display name, and resolved phone number. Raw LID values and WhatsApp JID suffixes are not printed. Both `notify` and `append` message-upsert events are handled so commands sent by the linked account itself are not silently skipped; duplicate message IDs are suppressed.

Example output fields:

- Private: scope, sender, number, command.
- Group: scope, group, groupId, sender, number, command.

Set `LOG_LEVEL=info` for normal operation or `LOG_LEVEL=debug` for troubleshooting. Baileys protocol logs remain silent in either mode.

### PN/LID identity resolution (v0.5.1)

For incoming command logs, sender identity resolution prioritizes the phone-number fields exposed by Baileys: `remoteJidPn` for direct chats and `participantPn` for groups. It then checks `remoteJidAlt`, `participantAlt`, and the available sender/participant JID fields. If those fields contain only a LID, the handler tries Baileys' local `getPNForLID()` cache. It never converts the numeric portion of an `@lid` into a phone number. When WhatsApp does not provide a PN and Baileys has no cached mapping, the console reports `number=unresolved`; this is an upstream privacy/data availability limitation, not a value the bot can safely infer.

## Owner-controlled self-access

Self-access is enabled by default. On first startup, the bot creates the local JSON runtime configuration file at data/configuration.json:

```json
{
  "schemaVersion": 1,
  "selfAccessEnabled": true,
  "updatedAt": "ISO-8601 timestamp"
}
```

The owner controls this feature from the WhatsApp **Message yourself / Pesan ke diri sendiri** chat:

- `.selfaccess status` — show current state and JSON storage path
- `.selfaccess on` — allow the bot to process its own self-chat commands
- `.selfaccess off` — block ordinary commands sent in the bot's own self-chat

The `.selfaccess` control command remains available while the feature is disabled, so the owner can turn it back on without editing files or restarting the bot. Only the authenticated owner self-chat can change this setting. Commands from other chats are not granted self-access by this setting.

The state is written atomically to JSON and survives restarts. The file is local-only, excluded from Git, and created with restrictive file permissions where supported. If the JSON is malformed or has an unsupported schema, startup fails with an error rather than silently overwriting the owner's configuration. Back up and repair the file manually if that occurs.

## Sender identity: PN and LID

Baileys may identify a sender with a Linked Identity JID ending in @lid, rather than a phone-number JID ending in @s.whatsapp.net. A LID is an opaque identifier; its digits must not be interpreted as a phone number.

For incoming sender checks, the handler:
1. Prefers participantAlt or remoteJidAlt when Baileys supplies an alternate phone-number JID.
2. Otherwise asks Baileys' cached LID mapping for the phone-number JID.
3. Also checks the cached owner phone-number → LID mapping.
4. Keeps the original remoteJid for replies.

A reverse LID → phone-number lookup is only possible when Baileys has learned and cached the mapping. If no mapping is available, the bot fails closed. Self-chat commands use the logged-in account's own JID/LID identity and do not treat a LID as a phone number.

## Local Instagram Reel downloader

The owner-only `.igdownload <URL>` command runs on the same Termux/Node host as the bot. It invokes the isolated project Python interpreter and the upstream yt-dlp library directly; no Vercel deployment, public endpoint, API key, or `IG_REEL_API_URL` setting is required.

After pulling the release, run `npm run setup:python` once to install the pinned `yt-dlp` dependency into `.venv`. The command accepts Instagram Reel URLs, downloads one video into a private temporary directory, enforces `MAX_MEDIA_MB`, sends the bytes to the originating WhatsApp chat, then removes the temporary file. It uses no Instagram login, cookies, or saved session and does not bypass private-account restrictions, login walls, challenges, or other access controls. Availability depends on Instagram's public page and yt-dlp's current extractor support.

Example:

```text
.igdownload https://www.instagram.com/reel/SHORTCODE/
```

Only download content you own or have permission to save. A successful download does not grant permission to repost or monetize the content; publishing remains a separate owner action.


## Instagram login

The bridge pins `instagrapi==3.2.26`. When restoring an existing session, it loads the saved settings and preserves their app/device profile rather than forcing a new profile. After pulling code, run `npm run setup:python` so the Termux `.venv` receives the pinned dependency. A `ClientNeedsUpgradeError` is not proof that the password is wrong; stop repeated retries and review the account in the official Instagram app.


The project uses the public upstream `subzeroid/instagrapi` release `3.2.26` (MIT; repository: https://github.com/subzeroid/instagrapi). The integration uses its documented `Client`, `load_settings()`, `login()`, and `dump_settings()` interfaces; the upstream library remains an installed dependency rather than a copied or vendored fork. Upstream installation requires Python 3.11 or newer.

1. Install the isolated Python dependencies with `npm run setup:python`. This creates `.venv` and installs the pinned upstream dependency from `requirements.txt`.
2. Keep `PYTHON_BIN=./.venv/bin/python` in `.env`. The bridge also auto-prefers `.venv/bin/python` when the value is the default `python3`.
3. Put your own IG_USERNAME and IG_PASSWORD in the local .env.
4. In the WhatsApp self-chat, send .igstatus or .iglogin.
5. The bridge uses the upstream-supported session flow: load saved settings when present, call `Client.login()` to validate or refresh the session, then persist with `dump_settings()`.
6. If Instagram requests a supported verification code, set IG_VERIFICATION_CODE locally in .env and retry. Clear the value after successful login.

On Termux/Android, the setup script installs the native `python-pillow` package and adds the Termux User Repository index for Android wheels, following the upstream Termux installation guidance. The virtual environment is created with system-site-package visibility so it can use Termux's Pillow build. The upstream project notes that Android/Termux is not a fully verified platform for every private transport dependency; wheel installation alone does not guarantee runtime compatibility.

If the package is missing, the bridge now returns an actionable dependency error that identifies the interpreter path rather than a raw traceback. Run `npm run check:python-deps` to verify the interpreter, instagrapi, and Pillow without logging in.

Some Instagram challenges must be completed in the official Instagram app. The bot does not bypass those checks. Do not repeatedly retry a failed login.




## Instagram provider orchestration v0.10.7

Authentication and publishing use a persistent provider registry:

1. The provider that last validated successfully is checked first on the next run, allowing its saved session to be reused.
2. If no successful provider is recorded, IgFlare is checked first.
3. Instagrapi remains the secondary provider.

IgFlare is an unofficial private API client and is not affiliated with Meta or Instagram. Its use may conflict with Instagram's terms and may result in account restrictions. Use only accounts you own or are authorized to operate. The bot does not bypass login challenges, checkpoints, two-factor authentication, or rate limits.

Install Node dependencies after pulling:

```bash
npm install --no-audit --no-fund --package-lock=false
```

Add a persistent key to the local `.env` (never commit it):

```bash
openssl rand -base64 32
```

Copy the generated value to `IG_SESSION_ENCRYPTION_KEY`. Keep the key stable: changing it makes the existing encrypted IgFlare session unreadable. The encrypted session is stored at `IGFLARE_SESSION_FILE` (default `data/private/igflare-session.enc`) with restrictive file permissions. Do not delete or overwrite it as a troubleshooting step.

Provider state is stored locally in `data/private/instagram-auth-state.json`. It records provider outcomes and cooldowns, but never passwords, cookies, access tokens, or verification codes.

Owner-only WhatsApp commands:
- `.igproviders` — show the last successful provider, cooldowns, error codes and manual-review blocks.
- `.igauthreset CONFIRMED` — clear a persisted authentication block only after reviewing the account in the official Instagram app.
- `.igpublishresolve CONFIRMED` — clear an uncertain-publish block only after checking whether the post or Reel already exists in the Instagram profile. Never use this to trigger a blind retry.

A rate-limit response pauses all provider login attempts for at least five minutes. A checkpoint, challenge, 2FA, bad-password, or suspension result stops authentication and requires manual account review. A network failure applies provider cooldown; the orchestrator does not repeat a login in the same run. An upload with an uncertain outcome blocks further uploads until manually reconciled, preventing duplicate posts.

IgFlare's private protocol is version-sensitive and has not been verified against the live Instagram service by this repository's CI. Automated tests use mocked providers and encrypted-session fixtures only; they do not authenticate against Instagram or prove live publishing compatibility.

## Singleton Chokidar supervisor and hot reload v0.10.0

Use `npm start` (or `npm run dev`) to start the supervisor. Do not run `node src/index.js` directly. The supervisor owns one bot worker and one Chokidar watcher. When `$ git pull` changes runtime source, the watcher waits for writes to settle, batches events for 2.2 seconds, stops the old worker, confirms its exit, then starts exactly one replacement. It never intentionally overlaps old and new bot workers.

A per-project exclusive lock is stored under `data/runtime/supervisor.lock` with restrictive filesystem permissions. A second `npm start` for the same project is rejected. The lock records the supervisor PID and a random ownership token. Locks are never auto-deleted as stale: this avoids a race where one startup could remove another startup's fresh lock. If the terminal or phone kills the supervisor forcefully, inspect `data/runtime/supervisor.lock/owner.json` and verify that its PID is no longer running before removing the stale lock directory manually. Unverifiable locks are left untouched. The worker verifies its supervisor parent and exits if it becomes orphaned. Restart attempts use bounded exponential backoff.

Watched paths are `src/`, `plugins/`, `python/`, `scripts/`, `package.json`, `package-lock.json`, `npm-shrinkwrap.json`, and `requirements.txt`. Runtime state, credentials, WhatsApp sessions, Instagram sessions, `.env`, `node_modules/`, `.venv/`, `data/`, `.git/`, build output, and documentation are excluded.

If an npm dependency manifest changes during a pull, the supervisor refreshes Node packages with `npm install --no-save --ignore-scripts --no-audit --no-fund --package-lock=false` before restarting the worker. Dependency lifecycle scripts are deliberately disabled. Native dependencies that require install scripts may need a separately reviewed installation. Changes to Python dependency declarations do not trigger an automatic pip installation; run `npm run setup:python` explicitly after reviewing those changes.

If a stale lock remains after a forced kill, inspect it before cleanup:

```bash
cat data/runtime/supervisor.lock/owner.json
PID=12345  # Replace with the pid value shown in owner.json
if kill -0 "$PID" 2>/dev/null; then
  echo "Supervisor PID is still active; do not remove the lock."
else
  rm -rf data/runtime/supervisor.lock
fi
```

Do not remove the lock while its recorded supervisor PID is running.

The worker is refreshed automatically when application source changes. Changes to the supervisor itself, its watch policy, or the supervisor's Chokidar dependency also require one controlled supervisor restart: press Ctrl+C in the terminal and run `npm start` again. The current worker is still refreshed by the pull before that notice is printed.

The terminal shows one long-lived supervisor and at most one active bot worker. During reload, the previous worker must exit before its replacement starts. If the old worker cannot be confirmed stopped, the supervisor refuses to start another copy. A watcher error stops the supervisor rather than silently continuing with stale code.

## Owner & bot operator console v0.9.0

The operators below are accepted only when all conditions are true: the sender resolves to an authorized owner, the command is an outgoing message from the linked bot account (`key.fromMe=true`), and the destination is that account's own private self-chat. Group chats and commands sent by an owner from another chat are rejected. The feature also follows the persisted self-access switch.

### Expression evaluator

`=>` evaluates a small, purpose-built expression language. Examples:

```text
=> 1 + 2 * 3
=> sqrt(144) + pow(2, 8)
=> upper("autopilot")
=> len("hello")
```

Supported operators: `+`, `-`, `*`, `/`, `%`, `**`, parentheses, numeric constants (`pi`, `e`) and simple literals. Approved functions include common math functions plus `len`, `upper`, and `lower`. It is not JavaScript eval: it does not expose Node.js globals, process access, file access, modules, network APIs, or arbitrary function calls.

### CLI operator

`# AUTOPILOT INSTREGRAMER

**Current release: 0.9.0** — owner-only operator console (`=>` expression evaluator and `# AUTOPILOT INSTREGRAMER

 approved CLI), detailed Instagram profile card, persistent autopilot intake, and scheduled publishing.

WhatsApp self-bot for publishing Instagram feed images and Reels. Version 0.6.1 adds reproducible Python environment setup and interpreter detection for the Instagram bridge; version 0.6.0 introduced the persistent, owner-controlled publishing queue.

## Release 0.6.1

- Pin the maintained upstream `instagrapi` dependency to 3.2.26.
- Add `npm run setup:python` and `npm run check:python-deps`.
- Prefer the project `.venv` when the configured interpreter is the generic `python3` default.
- Return structured setup guidance when `instagrapi` or Pillow is missing instead of an uncaught import traceback.
- Add Termux-specific installation for native Pillow and Android dependency wheels.

## Stack

- Node.js 20+ — WhatsApp WebSocket and dynamic ESM plugins
- Baileys 7.1.1 — WhatsApp linked-device connection
- Python 3.11+ — Instagram client bridge
- instagrapi 3.2.26 — pinned upstream Instagram private/mobile API wrapper

## Important compatibility and account-risk notice

Baileys is an unofficial WhatsApp Web protocol library, not a WhatsApp-supported API. The WhatsApp Web protocol can change and cause authentication or connection failures.

instagrapi is an unofficial, reverse-engineered Instagram client, not an API endorsed by Meta. Instagram can change its private endpoints at any time. Automated login or publishing may trigger a checkpoint, 2FA, rate limits, temporary restrictions, or account logout. Use only accounts you own. Do not use this project for spam, scraping, mass engagement, or bypassing platform security controls.

Password login is performed locally on the machine running the bot. The Instagram password is read from .env, never embedded in source code, command-line arguments, WhatsApp messages, or Git commits. After a successful login, instagrapi stores a reusable session in data/private/instagram-session.json; protect that file like a password.

## Environment-file policy

- .env.example is the tracked template.
- A real .env is local configuration and must remain untracked.
- .gitignore ignores .env and .env.*, with an explicit exception for .env.example.
- git pull does not replace an ignored, untracked .env file.
- Never copy .env.example over an existing .env.

## Requirements

- Node.js 20+
- Python 3.11+
- pip
- Your own WhatsApp account
- Your own Instagram account

## Installation

```bash
git clone https://github.com/razzaqinspires/autopilot-instregramer.git
cd autopilot-instregramer
npm install
npm run setup:python

# Create local config only if one does not already exist.
[ -f .env ] || cp .env.example .env
nvim .env
```

Set these values in .env:

```dotenv
OWNER_NUMBER=your_owner_whatsapp_number_in_international_digits
PAIRING_NUMBER=the_whatsapp_account_to_link_in_international_digits
WHATSAPP_AUTH_MODE=pairing
IG_USERNAME=your_own_instagram_username
IG_PASSWORD=your_instagram_password
IG_VERIFICATION_CODE=
IG_SESSION_FILE=./data/private/instagram-session.json
PYTHON_BIN=./.venv/bin/python
```

For an Indonesian number, use 62 plus the mobile number without the leading 0, spaces, or +. A number beginning 08... should be entered as 628.... OWNER_NUMBER and PAIRING_NUMBER must each resolve to 8–15 digits. OWNER_NUMBER and PAIRING_NUMBER may be different. Both numbers are authorized to run owner commands: OWNER_NUMBER is the external controller, while PAIRING_NUMBER is the WhatsApp account linked to the bot. Any other number is rejected. If both roles use one account, set both values to the same number. An empty PAIRING_NUMBER falls back to OWNER_NUMBER.

WHATSAPP_AUTH_MODE accepts:
- pairing — prints an 8-character phone-number pairing code (default).
- qr — prints a QR code in the terminal.

Never paste your Instagram password or verification code into this repository, GitHub Issues, or this chat.

## Start and pair WhatsApp

```bash
npm run check:all
npm start
```

For pairing-code mode, use the code printed in the terminal:

WhatsApp → Linked devices → Link a device → Link with phone number instead.

For QR mode, open WhatsApp → Linked devices → Link a device and scan the QR code displayed in the terminal.

The connection handler requests the pairing code after Baileys reports connection=connecting or provides a QR update. If the pairing-code request fails and a QR update is available, the bot prints the QR as a fallback. Baileys' connection guide documents these connection-update events as valid points to request a pairing code: https://github.com/WhiskeySockets/baileys.wiki-site/blob/main/docs/socket/connecting.md

If the bot reports loggedOut (usually HTTP status 401), WhatsApp rejected the saved local auth state. The bot deliberately stops reconnecting with that rejected state and does not delete it automatically. Preserve the old session as a backup before creating a new one.

Assuming SESSION_DIR=./session, run:

```bash
cd ~/autopilot-instregramer
mkdir -p data/private/session-backups
if [ -d session ]; then
  mv session "data/private/session-backups/session-$(date +%Y%m%d-%H%M%S)"
fi
npm start
```

If you configured another SESSION_DIR, move that exact directory instead. A fresh local pairing attempt cannot resolve an upstream WhatsApp protocol failure, an account restriction, or a server-side rate limit.

## How to send commands (important for self-bot mode)

This project pairs the owner's own WhatsApp account as the bot. Send commands to the account's own Message yourself / Pesan ke diri sendiri chat, not to another contact.

The message handler accepts commands from exactly two configured identities: OWNER_NUMBER (external owner/controller) and PAIRING_NUMBER (the linked bot account). Both are authorized in private chats and groups. Private outgoing commands marked fromMe=true are attributed to the linked account, and must target that account's own PN/LID self-chat. Incoming commands from OWNER_NUMBER are accepted when sent to the linked bot account. All other senders are rejected.

A message sent from the linked account to its own self-chat is marked fromMe=true on the linked device. The handler validates that destination against PAIRING_NUMBER, not OWNER_NUMBER, so the two configured roles can be different.

## Console logging v0.5.0

The console uses a compact colored application logger with timestamps and severity labels. Baileys' internal Pino protocol output is silenced separately so it does not flood the terminal. Application logs remain active.

Only messages recognized as commands are logged; ordinary text and media-only messages are not logged. Private command logs show the sender display name and resolved phone number. Group command logs show the group subject, cropped group ID (the portion before the @ suffix), sender display name, and resolved phone number. Raw LID values and WhatsApp JID suffixes are not printed. Both `notify` and `append` message-upsert events are handled so commands sent by the linked account itself are not silently skipped; duplicate message IDs are suppressed.

Example output fields:

- Private: scope, sender, number, command.
- Group: scope, group, groupId, sender, number, command.

Set `LOG_LEVEL=info` for normal operation or `LOG_LEVEL=debug` for troubleshooting. Baileys protocol logs remain silent in either mode.

### PN/LID identity resolution (v0.5.1)

For incoming command logs, sender identity resolution prioritizes the phone-number fields exposed by Baileys: `remoteJidPn` for direct chats and `participantPn` for groups. It then checks `remoteJidAlt`, `participantAlt`, and the available sender/participant JID fields. If those fields contain only a LID, the handler tries Baileys' local `getPNForLID()` cache. It never converts the numeric portion of an `@lid` into a phone number. When WhatsApp does not provide a PN and Baileys has no cached mapping, the console reports `number=unresolved`; this is an upstream privacy/data availability limitation, not a value the bot can safely infer.

## Owner-controlled self-access

Self-access is enabled by default. On first startup, the bot creates the local JSON runtime configuration file at data/configuration.json:

```json
{
  "schemaVersion": 1,
  "selfAccessEnabled": true,
  "updatedAt": "ISO-8601 timestamp"
}
```

The owner controls this feature from the WhatsApp **Message yourself / Pesan ke diri sendiri** chat:

- `.selfaccess status` — show current state and JSON storage path
- `.selfaccess on` — allow the bot to process its own self-chat commands
- `.selfaccess off` — block ordinary commands sent in the bot's own self-chat

The `.selfaccess` control command remains available while the feature is disabled, so the owner can turn it back on without editing files or restarting the bot. Only the authenticated owner self-chat can change this setting. Commands from other chats are not granted self-access by this setting.

The state is written atomically to JSON and survives restarts. The file is local-only, excluded from Git, and created with restrictive file permissions where supported. If the JSON is malformed or has an unsupported schema, startup fails with an error rather than silently overwriting the owner's configuration. Back up and repair the file manually if that occurs.

## Sender identity: PN and LID

Baileys may identify a sender with a Linked Identity JID ending in @lid, rather than a phone-number JID ending in @s.whatsapp.net. A LID is an opaque identifier; its digits must not be interpreted as a phone number.

For incoming sender checks, the handler:
1. Prefers participantAlt or remoteJidAlt when Baileys supplies an alternate phone-number JID.
2. Otherwise asks Baileys' cached LID mapping for the phone-number JID.
3. Also checks the cached owner phone-number → LID mapping.
4. Keeps the original remoteJid for replies.

A reverse LID → phone-number lookup is only possible when Baileys has learned and cached the mapping. If no mapping is available, the bot fails closed. Self-chat commands use the logged-in account's own JID/LID identity and do not treat a LID as a phone number.

## Instagram login

The bridge pins `instagrapi==3.2.26`. When restoring an existing session, it calls `load_settings(..., override_app_version=True)` to migrate the app version, version code and Bloks hash to the installed library's supported profile while retaining the saved device identity and session data. After pulling code, run `npm run setup:python` so the Termux `.venv` actually receives the pinned dependency update. A `ClientNeedsUpgradeError` is not proof that the password is wrong; if it persists after one update/retry, stop retrying and review the account in the official Instagram app.


The project uses the public upstream `subzeroid/instagrapi` release `3.2.26` (MIT; repository: https://github.com/subzeroid/instagrapi). The integration uses its documented `Client`, `load_settings()`, `login()`, and `dump_settings()` interfaces; the upstream library remains an installed dependency rather than a copied or vendored fork. Upstream installation requires Python 3.11 or newer.

1. Install the isolated Python dependencies with `npm run setup:python`. This creates `.venv` and installs the pinned upstream dependency from `requirements.txt`.
2. Keep `PYTHON_BIN=./.venv/bin/python` in `.env`. The bridge also auto-prefers `.venv/bin/python` when the value is the default `python3`.
3. Put your own IG_USERNAME and IG_PASSWORD in the local .env.
4. In the WhatsApp self-chat, send .igstatus or .iglogin.
5. The bridge uses the upstream-supported session flow: load saved settings when present, call `Client.login()` to validate or refresh the session, then persist with `dump_settings()`.
6. If Instagram requests a supported verification code, set IG_VERIFICATION_CODE locally in .env and retry. Clear the value after successful login.

On Termux/Android, the setup script installs the native `python-pillow` package and adds the Termux User Repository index for Android wheels, following the upstream Termux installation guidance. The virtual environment is created with system-site-package visibility so it can use Termux's Pillow build. The upstream project notes that Android/Termux is not a fully verified platform for every private transport dependency; wheel installation alone does not guarantee runtime compatibility.

If the package is missing, the bridge now returns an actionable dependency error that identifies the interpreter path rather than a raw traceback. Run `npm run check:python-deps` to verify the interpreter, instagrapi, and Pillow without logging in.

Some Instagram challenges must be completed in the official Instagram app. The bot does not bypass those checks. Do not repeatedly retry a failed login.


 accepts only exact commands from a built-in owner-maintenance allowlist. Use the $ help command to show the current list. It includes system and disk diagnostics, Git status/log/diff/fetch/pull, npm dependency and project checks, Python environment checks, the project-aware Instagram dependency installer, and project-local directory creation.

The npm install command runs with --ignore-scripts --no-audit --no-fund --package-lock=false. The pip install --upgrade instagrapi shortcut delegates to npm run setup:python, which installs the pinned requirements.txt into the project's .venv and retains the Termux-specific setup. It does not install into the global Termux Python. pip list, pip show instagrapi, and pip check only inspect .venv.

The mkdir -p <path> command accepts only a relative path inside the project. Absolute paths, parent traversal (..), and symbolic-link path components are rejected. Commands execute as fixed executable + argument arrays with shell: false, a fixed project working directory, a restricted environment, execution timeouts, and capped output. Arbitrary commands, custom arguments, shell pipelines, redirection, command substitution, and unrestricted file access remain blocked. The supervisor hot-reloads watched source files; changes to package/dependency manifests may require a controlled supervisor restart.

**Security note:** unrestricted remote JavaScript or shell execution is intentionally not provided. An unrestricted operator would turn a compromised WhatsApp linked-device session into unrestricted host access, including local Instagram credentials, session files, and other data. Keep Termux and the WhatsApp linked-device account protected.


## Instagram session validation and login safety v0.10.1

The Instagram command flow separates session validation from password authentication:

- `.igstatus`, `.profile`, and `.igprofile` restore the saved session using `login_by_sessionid()` and read the account profile. They do not call `Client.login(username, password)` and never start a password-login/CAA flow.
- `.iglogin` is the only WhatsApp command that starts an explicit username/password login. A local two-minute cooldown and single-flight guard prevent repeated login submissions.
- `.igpost` and `.igreel` use the saved session. When the session is missing or rejected, they stop and ask the owner to use `.iglogin`; they do not silently start a password login.
- All Python bridge requests are serialized in the Node process and also protected by a filesystem lock, preventing concurrent writes to the same session file.
- Profile/status snapshots are shared for 20 seconds to avoid repeated account-info requests from alias commands.
- The session loader preserves the app/device profile stored with the session. It does not force `override_app_version=True` on every request.
- Login failures preserve the failed client instance long enough to collect sanitized diagnostics: Python/platform, whether settings were loaded, app version/code, presence-only flags for device/phone/UUID identifiers and Bloks hash, saved-session presence, HTTP status, and selected CAA outcome flags. Identifier values, raw responses, cookies, session IDs, credentials, and verification codes are never emitted.

The repository pins `instagrapi==3.2.26`. Release 0.10.3 fixes a diagnostics gap where the failed login client's device/app profile was discarded before error reporting. It does not change the Instagram authentication flow. The upstream release notes do not establish a guaranteed password-login/CAA fix. Upstream documentation says that `needs_upgrade` can be the legacy fallback error after an earlier CAA response; that error by itself does not identify why CAA failed. Do not repeatedly retry, rotate app profiles, or rotate proxies based only on that message. Inspect the account in the official Instagram app and preserve the sanitized diagnostics from one necessary login attempt.

To verify the current Python environment without logging in:

```bash
npm run check:python-deps
npm run check:python
```

After a failed `.iglogin`, do not send it repeatedly. `.igstatus` and `.profile` are now read-only session checks and will not re-attempt password login.

## Instagram profile card v0.8.0

Use `.igprofile` (or `.profile`) in the owner's WhatsApp self-chat to load the authenticated Instagram account profile. The response displays the account name and username, user ID, follower count, following count, media count, public/private visibility, verification flag, biography, external link, profile URL, profile-photo URL, local session status, client version, app profile, and check timestamp. `.igstatus` and `.iglogin` also report the account statistics after successful authentication.

The profile lookup uses the logged-in account's own account-info endpoint. Counts are the values returned by Instagram at check time; this command does not enumerate, export, or inspect individual followers. A successful response confirms that the local client authenticated and that a session file was saved; it does not guarantee that every Instagram feature is available.

## Instagram Autopilot v0.7.1

The persistent autopilot is controlled from WhatsApp:

- `.igauto status` — show enabled state, locked hashtags, daily slots and checkpoints.
- `.igauto tags #tag1 #tag2` — lock up to 30 hashtags.
- `.igauto on` — persistently enable the scanner; the first eligible item is queued for near-immediate publication.
- `.igauto off` — disable discovery; already queued posts are not cancelled.
- `.igauto scan` — scan the local inbox once.

The scanner runs every two minutes while enabled and after restart automatically resumes from `data/autopilot/config.json`. It does not require a Meta Access Token. It reads MP4 files and same-basename JSON sidecars from `data/autopilot/inbox/`. A sidecar must include:

```json
{
  "sourceId": "stable-unique-content-id",
  "rights": "owned",
  "hashtags": ["robotics", "ai"],
  "caption": "Original caption #robotics #ai"
}
```

For licensed content, set `"rights": "licensed"` and provide a non-empty `"licenseProof"` reference. Items without a stable source ID, matching locked hashtag, MP4 file, or accepted rights declaration are ignored. Source IDs are stored in a persistent checkpoint and are also unique in the publishing queue; a source cannot be queued twice. The source video is retained in the inbox.

FFmpeg adds the configured `@username` watermark at 50% opacity in the lower-left corner. Font size is derived from the smaller video dimension, so portrait, square and landscape videos keep a proportional watermark without changing their source aspect ratio. Install FFmpeg on Termux with `pkg install ffmpeg`.

Default local timezone: `Asia/Jakarta`. Default slots: 09:00, 12:00 and 17:00, with at most three scheduled/published posts per local calendar day. The first eligible item after initial activation is queued approximately one minute ahead; subsequent items use the next available slot. The slot planner counts existing queued, publishing and published jobs to avoid collisions and continues into later dates when a day is full. This is a configurable baseline, not a guarantee of reach.

**Content-source limitation:** this release does not scrape, download, or republish arbitrary third-party Instagram videos. The inbox must contain content you own or are licensed to publish. Autopilot uses the same local Instagram username/password login and saved `instagrapi` session as `.iglogin`; it does not use Meta Access Tokens. After successful login, the authenticated Instagram username is copied into the Autopilot watermark profile automatically. Local font detection writes `data/autopilot/font-profile.json` and selects an installed Android/Linux font for FFmpeg. Public hashtag search is not used to bypass Instagram security or content permissions.

Runtime state, media and checkpoints are local-only and ignored by Git. Back up `data/autopilot/config.json` and the queue directory if moving hosts.

## Commands

Default prefixes: ., !, #, /.

| Command | Usage | Description |
|---|---|---|
| help | .help | Show available commands |
| ping | .ping | Check bot response |
| selfaccess | .selfaccess status/on/off | Owner control for self-chat access |
| igstatus | .igstatus | Validate Instagram login, session and account statistics |
| igprofile | .igprofile / .profile | Show Instagram profile card, follower/following counts and account state |
| iglogin | .iglogin | Login with password or restore session |
| igpost | Image attachment + .igpost caption | Publish one feed image |
| igreel | MP4 attachment + .igreel caption | Publish one Reel |

Send the image/video with its command in the caption, or reply to a media message with the command. The bot accepts owner commands only. Captions are limited to 2,200 characters.

## Publishing pipeline

1. Download WhatsApp media to a temporary local file.
2. Invoke the Python bridge with JSON over stdin; credentials are inherited through environment variables and are not passed as process arguments.
3. Load and validate the instagrapi session, or login using username/password.
4. Upload directly from the local file using photo_upload() or clip_upload().
5. Save refreshed session settings and delete the temporary media file.

Pillow-readable images that are not JPEG are normalized to JPEG. Reels currently require MP4.

## Security controls

- Owner-only command execution, exact self-chat validation, and persisted owner-controlled self-access.
- .env, .env.* (except .env.example), WhatsApp session folders, Python virtual environments, and Instagram session files are ignored by Git.
- Instagram session directory is created with restrictive permissions where supported; session file mode is set to 0600.
- Password is not passed in process arguments or logged intentionally.
- Do not upload the Instagram session JSON or WhatsApp auth state to GitHub.
- Use a dedicated host account with restricted filesystem access and disk encryption where available.

## Checks

```bash
npm run check
npm test
npm run check:python
npm run check:python-deps
# or all checks:
npm run check:all
```

## Known limitations

- Baileys depends on an unofficial WhatsApp Web protocol and can be affected by upstream or account-side changes.
- Pairing and QR authentication depend on WhatsApp's linked-device service and account security state.
- Reverse LID → phone-number resolution is limited to mappings Baileys has previously cached.
- instagrapi's private API behavior is not stable and can break when Instagram changes its app protocol.
- Login challenge and 2FA behavior depends on the account-specific security flow.
- Carousel publishing, multi-account support, public dashboard, and automatic content discovery are not implemented yet. Scheduling supports one local account and one media item per job.
- This is not an official WhatsApp or Meta integration.

## License

MIT. See LICENSE.

## Instagram Autopilot Queue (v0.6.0)

The owner can schedule a feed image or Reel from WhatsApp. The scheduler runs locally with the bot, persists jobs in `data/queue/jobs.json`, and stores copied media under `data/queue/media/`. Both paths are ignored by Git. A queued job survives process restarts on the same host.

Commands (send as the owner in self-chat or an authorized group):

```text
.igqueue help
.igqueue add 2026-12-10T09:00:00+07:00 image Caption text #hashtag
.igqueue add 2026-12-10T18:30:00+07:00 reel Reel caption #hashtag
.igqueue list
.igqueue cancel JOB_ID
.igqueue retry JOB_ID
```

Attach the image/video to the `.igqueue add` command, or reply to a media message with the command. Schedule timestamps must include an explicit timezone offset or Z suffix. The scheduler checks every 15 seconds, publishes due jobs serially, and retries failures up to three attempts with a delay. The queue holds at most 100 active jobs. Failed jobs remain visible for inspection; use retry after resolving the underlying login, media, network, or Instagram restriction issue.

Important behavior:
- Scheduling is not a guarantee that Instagram will accept a post at an exact second. The scheduler starts a due upload on its next polling cycle; upload duration and Instagram processing are outside the bot's control.
- The host must remain online and the Node process must be running. This is not a cloud scheduler.
- A job stores a local media copy. Do not manually move or delete files inside `data/queue/`.
- The bot does not scrape trends, auto-follow, auto-like, mass-comment, or bypass Instagram security checks. Those behaviors are intentionally excluded.
- This release handles one image or one MP4 Reel per scheduled job. Carousel, Stories, multi-account publishing, approval dashboard, analytics, and auto-generated captions remain future work.
- Use a conservative posting cadence and comply with Instagram's terms. This private API client is unofficial and may trigger account checkpoints or restrictions.


## Private-message sender identity correction

For private messages, the WhatsApp `remoteJid` is the chat destination. On an outgoing message (`key.fromMe=true`), it identifies the recipient and must never be treated as the command author. Version 0.6.0 resolves an outgoing author's number from the linked account identity instead. For incoming private messages, it prefers a direct phone-number `remoteJid`, then Baileys' PN/alternate fields. An unresolved LID remains unresolved; its digits are never interpreted as a phone number.

At startup, the application logs only the last four digits of `OWNER_NUMBER` to help diagnose configuration mismatches without printing the full number. `OWNER_NUMBER` must be the phone number authorized to issue commands. In self-bot mode, the linked account and owner should normally be the same account. Commands sent by the linked account to another contact are deliberately rejected; send them in the account's own Message yourself / Pesan ke diri sendiri chat. If you intend a different phone to control the bot, set that phone as `OWNER_NUMBER` and send commands from that phone to the linked account; verify that the incoming sender resolves to that number.
