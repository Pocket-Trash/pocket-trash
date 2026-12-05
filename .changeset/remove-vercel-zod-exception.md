---
"@app/api": patch
"@app/discord-bot": patch
"@app/scraper": patch
"@app/web": patch
---

Update the Vercel CLI to 68.0.0, which removes Zod 3, and drop the expired Zod audit exception. Override vulnerable tar, ws, and minimatch releases so the security audit passes without exceptions.
