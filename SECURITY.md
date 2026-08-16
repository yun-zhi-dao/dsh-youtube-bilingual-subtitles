# Security Policy

## Supported version

Only the latest published prerelease is supported while the project is experimental.

## Security design

- The Harness plugin refuses to load unless its Web server is bound to `127.0.0.1`.
- The HTTP route accepts one fixed Chrome extension origin.
- The extension pairs automatically and receives a random bearer token that rotates whenever the plugin restarts.
- Requests have strict JSON schemas, size limits, timeouts, bounded sessions, and model-output validation.
- API credentials remain in DeepSeek Harness.
- Caption and model text is rendered only through `textContent`; remote code, `eval`, and dynamic code generation are forbidden.

The bridge token is a local CSRF boundary, not a defense against a malicious process already running as the same OS user. Keep the workstation and browser profile trusted.

## Reporting a vulnerability

Open a GitHub security advisory when available, or create an Issue containing only non-sensitive reproduction details. Never paste API keys, bearer tokens, private captions, cookies, or account information.

## Unsafe configurations

Do not patch the plugin to listen on `0.0.0.0`, expose it through a public reverse proxy, allow wildcard CORS, or replace the fixed extension origin with `*`.
