# AUTOPILOT INSTREGRAMER

WhatsApp-controlled Instagram publisher. Version 0.2.0 uses a local Python bridge with instagrapi password login.

## Stack
- Node.js 20+ — WhatsApp WebSocket via Baileys and dynamic ESM plugins
- Python 3.11+ — Instagram client bridge
- instagrapi 3.2+ — unofficial Instagram private/mobile API wrapper

## Important compatibility and account-risk notice
instagrapi is an unofficial, reverse-engineered Instagram client, not an API endorsed by Meta. Instagram can change its private endpoints at any time. Automated login or publishing may trigger a checkpoint, 2FA, rate limits, temporary restrictions, or account logout. Use only an account you own and accept these risks. Do not use this project for spam, scraping, mass engagement, or bypassing Instagram security controls.

Password login is performed locally on the machine running the bot. The password is read from the local `.env` file, never embedded in source code, command-line arguments, WhatsApp messages, or Git commits. After a successful login, instagrapi stores a reusable session in `data/private/instagram-session.json`; subsequent operations validate and reuse it. Protect that file like a password.

## Environment-file policy
- Only `.env.example` is version-controlled and published.
- A real `.env` is local configuration and must remain untracked.
- `.gitignore` ignores `.env` and all `.env.*` files, with an explicit exception for `.env.example`.
- Normal `git pull` operations do not replace an untracked, ignored `.env` file.
- Never run `cp .env.example .env` over an existing configuration.

## Requirements
- Node.js 20+
- Python 3.11+
- pip
- An Instagram account you own
- WhatsApp account for the bot

## Setup
```bash
git clone https://github.com/razzaqinspires/autopilot-instregramer.git
cd autopilot-instregramer
npm install
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r requirements.txt

# Create local config only if it does not already exist.
[ -f .env ] || cp .env.example .env
nvim .env
```

Configure your own local values in `.env`:
```dotenv
OWNER_NUMBER=628xxxxxxxxxx
PAIRING_NUMBER=628xxxxxxxxxx
IG_USERNAME=your_own_instagram_username
IG_PASSWORD=your_instagram_password
IG_VERIFICATION_CODE=
IG_SESSION_FILE=./data/private/instagram-session.json
PYTHON_BIN=python3
```

Never paste your Instagram password or verification code into this repository, GitHub Issues, or this chat. The `.env`, WhatsApp session directory, Python virtual environment, and Instagram session directory are local-only.

## Updating without overwriting local configuration
```bash
cd ~/autopilot-instregramer
git status --short
git pull --ff-only origin main
npm install
```

Do not copy `.env.example` over `.env` during updates. If new configuration keys are added, compare the example with your local file and add only missing keys manually.

## WhatsApp browser identity and pairing

The socket advertises a Chrome web-browser identity with `Browsers.ubuntu('Chrome')` and keeps `syncFullHistory: false`. It does not advertise a Desktop/Postman client identity. This matches the browser-style configuration that has been reported to emit the QR/pairing event reliably in recent Baileys connection reports.

On a first run, the bot waits for Baileys to emit the `qr` field in `connection.update`, then requests a pairing code. Enter it on the phone:

WhatsApp → Linked devices → Link a device → Link with phone number instead.

The phone number in `.env` must contain country code and digits only, for example `628xxxxxxxxxx`; do not include `+`, spaces, or punctuation.

A `401 loggedOut` response means WhatsApp rejected the saved authentication state. The bot logs the disconnect details and deliberately does not reconnect forever using the same rejected credentials. It also does not delete session data automatically.

If the saved session is rejected and you need to pair again, preserve it as a backup and move it out of the active session path:

```bash
cd ~/autopilot-instregramer
mkdir -p data/private/session-backups
if [ -d session ]; then
  mv session "data/private/session-backups/session-$(date +%Y%m%d-%H%M%S)"
fi
npm start
```

This command assumes `SESSION_DIR=./session`. If you configured another `SESSION_DIR`, replace `session` with that exact directory. The old session is retained as a backup. A fresh pairing attempt may still be rejected by WhatsApp due to upstream protocol, account, or rate-limit conditions; resetting local credentials cannot fix a server-side Baileys issue.

## PN JID and LID handling

Baileys 7.x may deliver a sender as a Linked Identity JID ending in `@lid`, rather than a phone-number JID ending in `@s.whatsapp.net`. A LID is an opaque identifier, not an encoded phone number. The bot therefore does not extract digits from the LID and pretend they are a phone number.

For sender/owner checks, the handler:
1. Uses `participantAlt` or `remoteJidAlt` when Baileys supplies the alternate PN JID.
2. Otherwise asks `sock.signalRepository.lidMapping.getPNForLID()` for a previously learned mapping.
3. Also checks the cached owner PN → LID mapping via `getLIDForPN()`.
4. Keeps the original `remoteJid` for replies, so messages are sent to the actual conversation JID.

The reverse LID → PN lookup is only possible when Baileys has already learned and cached the mapping. WhatsApp does not provide a general lookup that can reveal the phone number behind every unknown LID. If no mapping exists, the phone number remains unavailable; owner-only commands fail closed rather than treating the LID's numeric component as a phone number.

## First Instagram login
1. Make sure local `.env` contains your own `IG_USERNAME` and `IG_PASSWORD`.
2. Send `.igstatus` or `.iglogin` to the bot from the owner WhatsApp number.
3. The Python bridge calls `Client.login(username, password)` and saves the session locally.
4. If Instagram requests a supported verification code, set `IG_VERIFICATION_CODE` locally in `.env` and retry. Clear the value after successful login. Some challenge flows require completing verification in the official Instagram app; the bot does not bypass those checks.

The first login may be blocked or challenged by Instagram. Do not repeatedly retry failed logins. Confirm account access in the official Instagram app and follow Instagram's own security prompts.

## WhatsApp commands
Default prefixes: ., !, #, /.

| Command | Usage | Description |
|---|---|---|
| help | .help | Show commands |
| igstatus | .igstatus | Validate Instagram login and session |
| iglogin | .iglogin | Login with username/password or restore session |
| igpost | Send image + .igpost caption | Publish a single image to feed |
| igreel | Send MP4 + .igreel caption | Publish a Reel |
| ping | .ping | Check bot response |

Send the image/video as an attachment with the command or reply to a media message. The bot accepts commands only from `OWNER_NUMBER`. Captions are limited to 2,200 characters.

## Publishing pipeline
1. Download media from the owner WhatsApp message into a temporary local file.
2. Invoke the Python bridge with JSON over stdin; credentials are inherited through environment variables and are not passed as process arguments.
3. Load and validate the saved instagrapi session, or log in using username/password.
4. Upload directly from the local file with `photo_upload()` or `clip_upload()`.
5. Save refreshed session settings and delete the temporary media file.

PNG and other Pillow-readable images are normalized to JPEG before feed upload. Reels currently require MP4.

## Security controls
- Owner-only command execution.
- `.env`, `.env.*` (except the tracked `.env.example`), session directories, and Python virtual environments are ignored by Git.
- Instagram session directory is created with restrictive permissions where supported; session file mode is set to 0600.
- Password is not passed in process arguments or logged intentionally.
- Do not upload the Instagram session JSON or WhatsApp auth state to GitHub.
- Use a dedicated host account with restricted filesystem access and disk encryption where available.

## Checks
```bash
npm run check
npm run check:python
```

## Known limitations
- Baileys relies on an unofficial WhatsApp Web protocol and can be affected by upstream protocol or account-side changes.
- Reverse LID → PN resolution is limited to mappings Baileys has previously cached.
- Private API behavior is not stable and can break when Instagram changes its app protocol.
- Login challenge and 2FA behavior depends on the account-specific security flow. Some challenges must be completed manually in the official app.
- No carousel, scheduling queue, multi-account support, or public dashboard in this release.
- This is not an official or Meta-supported integration.

## License
MIT. See LICENSE.
