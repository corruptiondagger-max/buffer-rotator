# Video link requirements

Buffer downloads each video from its link, so the link must:
- Load without a login.
- Point directly to the file, not a preview or share page.
- Stay available until Buffer has fetched it (avoid links that expire within minutes).

Accepted formats: mp4, mov, m4v, avi, webm. Max 1 GB per video.

## Common hosts

| Host | Works? | How to make a direct link |
|---|---|---|
| Dropbox | Yes | Change `?dl=0` to `?dl=1` |
| Google Drive | Small files only | `https://drive.google.com/uc?export=download&id=<FILE_ID>`; files over ~100 MB show a virus-scan page and fail |
| OneDrive | Sometimes | Use "Embed" link and replace `embed` with `download` |
| S3 / R2 / Backblaze / any CDN | Yes | Public object URL |
| YouTube / TikTok / Instagram page links | No | These are web pages, not files |

## Platform notes

- TikTok: vertical video works best; caption up to 2,200 characters.
- Instagram: posted as a Reel shared to the feed.
- YouTube: posted as a Short; a landscape video or one over 3 minutes needs to be a regular video, which this plugin doesn't set — tell the user.
- Facebook: posted as a Reel.
