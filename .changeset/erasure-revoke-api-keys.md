---
"@app/api": patch
---

Revoke every Clerk API key a user owns before account erasure deletes the Clerk user, and retry the step when a revoke fails.
