module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.setHeader('Allow', 'POST').status(405).end();
  const message = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
  if (!message?.trim()) return res.status(400).send('Expected a message');
  if (Buffer.byteLength(message) > 2048) return res.status(413).send('Maximum 2048 bytes');
  const {FEED_REPO, FEED_TOKEN, VERCEL_GIT_REPO_OWNER, VERCEL_GIT_REPO_SLUG} = process.env;
  const repo = FEED_REPO || (VERCEL_GIT_REPO_OWNER && VERCEL_GIT_REPO_SLUG &&
    `${VERCEL_GIT_REPO_OWNER}/${VERCEL_GIT_REPO_SLUG}`);
  if (!repo || !FEED_TOKEN) {
    console.error(!FEED_TOKEN ? 'FEED_TOKEN is missing' : 'FEED_REPO is missing');
    return res.status(503).send('Feed storage is not configured');
  }
  const url = `https://api.github.com/repos/${repo}/contents/docs/feed.json`;
  const headers = {Authorization: `Bearer ${process.env.FEED_TOKEN}`, 'Content-Type':'application/json'};
  const time = new Date().toISOString();
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const read = await fetch(url, {headers});
      if (!read.ok) throw Error(`GitHub read: ${read.status}`);
      const {sha,content} = await read.json();
      const entries = JSON.parse(Buffer.from(content,'base64').toString('utf8'));
      entries.unshift({time,message});
      entries.sort((a,b) => b.time.localeCompare(a.time));
      const data = Buffer.from(JSON.stringify(entries.slice(0,100)));
      const write = await fetch(url, {method:'PUT',headers,body:JSON.stringify({
        message:'Record notification',sha,content:data.toString('base64')
      })});
      if (write.status === 409) continue;
      if (!write.ok) throw Error(`GitHub write: ${write.status}`);
      return res.status(201).json({time});
    }
    return res.status(503).send('Feed busy; retry later');
  } catch (error) {
    console.error(error.message);
    return res.status(502).send('Feed storage unavailable');
  }
};
