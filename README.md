# Public notification feed

Publish only this folder as its own public GitHub repository on `main`. Enable Settings > Pages > Deploy from a branch > `main` / `docs`. Import the same repository into Vercel (Other preset, no build command). Set `FEED_REPO` to `owner/repo` and `FEED_TOKEN` to a fine-grained GitHub token restricted to that repository with Contents read/write permission. Redeploy after setting the variables. Do not put the token in Git or the Pages site.

Send a notification:

```sh
curl -i 'https://YOUR-PROJECT.vercel.app/api/notifications' \
  -H 'Content-Type: text/plain' --data 'Payment received'
```

HTTP 201 confirms a Git commit. Open `https://OWNER.github.io/REPO/` after Pages publishes the update. The list shows the latest 100 messages; **older messages remain public in Git history**. Never send secrets. Each submission makes one commit. For occasional notifications only: enable rate limiting at the hosting provider before sharing the write URL widely; GitHub limits how often Pages can build.
