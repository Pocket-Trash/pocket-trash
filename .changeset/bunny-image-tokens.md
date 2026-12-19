---
"@app/web": patch
"@app/api": patch
"@package/services": patch
"@package/storage": patch
"@package/database": patch
---

Sign image links so they keep working when Bunny enforces tokens. Search results now return signed image links, and preview seeding checks shared images through Bunny Storage.
