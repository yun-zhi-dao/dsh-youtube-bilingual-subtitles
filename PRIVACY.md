# Privacy Policy

Last updated: 2026-08-16

DSH YouTube Bilingual Subtitles has one purpose: translate caption text visibly rendered on the YouTube page into bilingual subtitles through the user's local DeepSeek Harness installation.

## Data processed

The extension processes:

- currently visible caption text;
- minimal playback timing used to order and expire captions;
- an ephemeral random session identifier;
- user preferences such as target language, font scale, and local Harness address.

It does **not** intentionally collect or transmit video URLs, video titles, channel names, YouTube account details, cookies, passwords, or general browsing history.

## Where data goes

Caption requests are sent only to the user-configured `http://127.0.0.1` DeepSeek Harness endpoint. Harness may then send caption text to the model provider configured by the user for the sole purpose of segmentation and translation. Consult that provider's privacy policy before configuring it.

## Storage and retention

- Preferences are stored in `chrome.storage.local`.
- A short-lived bridge token is stored in `chrome.storage.session` and expires when Harness restarts or the browser session ends.
- The extension does not persist caption or translation history.
- The Harness plugin keeps only bounded in-memory session state and an in-memory translation cache; both disappear when Harness stops.

## Telemetry and advertising

The project contains no analytics, telemetry, advertising SDK, affiliate tracking, or sale of user data.

## Remote code

All executable extension logic ships inside the extension package. Model output is treated as untrusted text/JSON and is never executed as code.

## Contact

Report privacy concerns through the repository's GitHub Issues without including private captions, credentials, or account data.
