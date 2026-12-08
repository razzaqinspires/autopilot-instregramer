# AUTOPILOT INSTREGRAMER

WhatsApp-controlled Instagram publisher. The bot receives a photo/video in WhatsApp, uploads the media to Cloudinary, then publishes it through Instagram Graph API.

## Stack

- Node.js 20+
- `@whiskeysockets/baileys` 7.x (WhatsApp WebSocket)
- ESM dynamic plugin loader
- Multi-prefix command parser
- Instagram Graph API
- Cloudinary media hosting

## Important requirements

1. Use a WhatsApp account you own or are authorized to operate. Baileys is an unofficial WhatsApp Web client; use responsibly and comply with WhatsApp terms.
2. Instagram publishing requires an eligible Instagram Professional account and valid Meta access token/permissions. A personal Instagram account is not supported by this publishing flow.
3. Media sent through WhatsApp is first uploaded to Cloudinary because Instagram Graph API needs a publicly accessible media URL when creating a publishing container.
4. Never commit `.env`, WhatsApp session files, access tokens, or credentials.

## Setup

```bash
git clone https://github.com/razzaqinspires/autopilot-instregramer.git
cd autopilot-instregramer
npm install
cp .env.example .env
nvim .env
```

Set `OWNER_NUMBER` and `PAIRING_NUMBER` in international format using digits only (Indonesia: `62...`). Configure the Instagram and Cloudinary values.

Start:

```bash
npm start
```

On first launch, the bot prints a WhatsApp Pairing Code. On the phone:
**WhatsApp → Linked devices → Link a device → Link with phone number instead**, then enter the code.

The pairing code is not a QR scan. Do not share the code or the `session/` directory.

## Commands

Default prefixes: `.`, `!`, `#`, `/`. Configure them with `PREFIXES`.

| Command | Usage | Description |
|---|---|---|
| help | `.help` | Show commands |
| igstatus | `.igstatus` | Check configured Instagram publishing credentials |
| igpost | Send image + `.igpost caption` | Publish a single image feed post |
| igreel | Send video + `.igreel caption` | Publish a Reel |
| ping | `.ping` | Check bot response |

Send the image/video as an attachment in the same WhatsApp message as the command, or reply to a media message with the command. The bot only accepts publishing commands from `OWNER_NUMBER`.

Example caption:
```text
.igpost New collection is available now. #brand #launch
```

## Plugin system

Put JavaScript ESM plugins in `plugins/`. Each plugin exports a default object:

```js
export default {
  name: 'example',
  commands: ['example', 'ex'],
  ownerOnly: true,
  async execute({ sock, message, args, reply, config }) {
    await reply('Plugin loaded');
  }
};
```

The loader imports all `.js` files from `plugins/` at startup. A broken plugin is logged and skipped without preventing other plugins from loading.

## Instagram publishing flow

1. Download WhatsApp media to a temporary file.
2. Upload media to Cloudinary and obtain a public HTTPS URL.
3. Create an Instagram media container (`/{ig-user-id}/media`).
4. Poll container status until ready (video/Reel).
5. Publish (`/{ig-user-id}/media_publish`).
6. Delete local temporary media.

## Security and limitations

- Owner-only command execution.
- No mass messaging, scraping, credential harvesting, or session sharing.
- Use a long-lived Meta token with only the permissions required for publishing.
- Cloudinary assets are uploaded as public delivery assets. Configure a dedicated folder and retention policy in Cloudinary.
- Instagram API availability, permissions, media constraints, and Graph API version are controlled by Meta. Set `IG_GRAPH_VERSION` to a currently supported version.
- This initial release supports one image post and one Reel per command. Carousel, scheduling queue, and multi-account management are not included yet.

## Troubleshooting

- `Instagram credentials are incomplete`: set `IG_USER_ID` and `IG_ACCESS_TOKEN`.
- `Cloudinary is not configured`: set all three Cloudinary credentials.
- `Unsupported media`: use JPEG/PNG image or supported MP4 video and check Meta's current media requirements.
- Pairing code not printed: confirm `PAIRING_NUMBER` is digits only and restart the bot.
- Logged out: remove the local session only if you intend to pair again. Never upload session files to GitHub.

## License

MIT. See [LICENSE](LICENSE).
