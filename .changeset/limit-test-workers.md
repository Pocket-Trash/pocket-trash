---
"@app/api": patch
"@app/discord-bot": patch
"@app/scraper": patch
"@app/web": patch
"@package/database": patch
"@package/feature-flags": patch
"@package/infisical-runner": patch
"@package/lint": patch
"@package/logger": patch
"@package/markdown": patch
"@package/queue": patch
"@package/services": patch
"@package/storage": patch
---

Limit each test suite to two workers so local test runs no longer exhaust memory.
