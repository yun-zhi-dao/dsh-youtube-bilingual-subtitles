# Contributing

Thanks for helping improve natural bilingual captions.

1. Keep the extension's single purpose and minimal permissions.
2. Do not add telemetry, remote code, account scraping, or transcript persistence without explicit design review.
3. Use synthetic caption fixtures; do not commit private or copyrighted transcripts.
4. Run `corepack pnpm run check` before opening a pull request.
5. Explain the evidence boundary: unit test, synthetic DOM fixture, real YouTube manual test, and real model test are different claims.

Bug reports should include Chrome version, extension version, Harness version, whether the video used manual or automatic captions, and a synthetic example when possible. Never include credentials.
