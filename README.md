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
- Never run `cp .env.example .env` over an existing configuration. The setup command below creates it only when it does not exist.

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
Use:
```bash
cd ~/autopilot-instregramer
git status --short
git pull --ff-only origin main
```

Do not copy `.env.example` over `.env` during updates. If new configuration keys are added in a future release, compare the example with your local file and add only the missing keys manually. The update process must not replace existing credentials or settings.

If Git reports that `.env` is tracked in an older local checkout, first inspect it without displaying its contents:
```bash
git ls-files --error-unmatch .env
```
If that command reports a tracked file, preserve a private backup, then untrack it:
```bash
cp -p .env .env.local-backup
git rm --cached -- .env
git add .gitignore
git commit -m "chore: stop tracking local environment"
```
Do not commit the backup. Keep it outside the repository or delete it after confirming your local `.env` is intact. The current GitHub repository does not contain a tracked `.env` file.

## Start
```bash
npm start
```

On first launch, link WhatsApp with the pairing code printed in the terminal: WhatsApp → Linked devices → Link a device → Link with phone number instead.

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
- Private API behavior is not stable and can break when Instagram changes its app protocol.
- Login challenge and 2FA behavior depends on Instagram's account-specific security flow. Some challenges must be completed manually in the official app.
- No carousel, scheduling queue, multi-account support, or public dashboard in this release.
- This is not an official or Meta-supported integration.

## License
MIT. See LICENSE.
