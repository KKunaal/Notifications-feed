# Public notification feed

Import this repository into Vercel (Other preset, repository root, no build command). `vercel.json` publishes `docs/` at `/`. Use the repository's default branch as the Vercel production branch. Set the Production variable `FEED_TOKEN` to a fine-grained GitHub token restricted to this repository with Contents read/write permission. If Vercel Git system variables are unavailable, also set `FEED_REPO` to `owner/repo`. Redeploy after setting the variables. Do not put the token in Git or the webpage.

Send a notification:

```sh
curl -i 'https://YOUR-PROJECT.vercel.app/api/notifications' \
  -H 'Content-Type: text/plain' --data 'Payment received'
```

HTTP 201 confirms a commit on the repository's default branch. Refresh `https://YOUR-PROJECT.vercel.app/` after Vercel deploys that commit. The list shows the latest 100 messages; **older messages remain in Git history**. Never send secrets. For occasional notifications only: enable rate limiting at the hosting provider before sharing the write URL widely.
