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

Limit workers, cap memory, and run one suite at a time so local test runs no longer exhaust memory.
