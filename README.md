# Buffer Rotator

Post videos across several separate Buffer logins, one video per account in turn:
video 1 → Account A, video 2 → Account B, video 3 → Account C, then back to A.

## What's inside

| Part | What it does |
|---|---|
| `rotate-videos` skill | Reads a CSV/spreadsheet of video links + captions, shows which account each video goes to, asks for a yes, then posts them one by one |
| `setup-buffer-accounts` skill | Walks through adding each Buffer login's API key |
| `buffer-rotator` connector | Small local server (Node 18+, no installs) that holds the keys, uploads each video to the right Buffer account and remembers whose turn is next |

Connector tools: `list_accounts`, `preview_rotation`, `post_video`, `set_next_account`, `rotation_history`.

## Setup

1. Install Node.js 18 or newer on the computer that runs Claude.
2. In each Buffer login: profile icon → Settings → API → create a key.
3. Ask Claude to "set up my Buffer accounts". It creates `~/.buffer-rotator/accounts.json`; put one entry per login:

```json
{
  "accounts": [
    { "label": "Main", "apiKey": "KEY_1", "service": "tiktok" },
    { "label": "Second", "apiKey": "KEY_2", "service": "tiktok" }
  ]
}
```

Rotation state (`state.json`) and a full log (`post-log.jsonl`) are kept in the same folder.

## Video list format

CSV with a header row:

```csv
video_url,caption,title
https://www.dropbox.com/s/abc/clip1.mp4?dl=1,First clip #fyp,
https://my-bucket.s3.amazonaws.com/clip2.mp4,Second clip,
```

Links must be direct, public downloads (mp4/mov/m4v/avi/webm, up to 1 GB).

## Behaviour

- Posts go into each account's Buffer queue (its own posting schedule) unless you ask for "post now" or a set time.
- The rotation only moves on after a successful post. If an account fails (queue full, disconnected, bad key), the next account is tried and the failure is reported.
- Buffer's free plan allows 10 scheduled posts per account and about 30 uploads per minute.

## Notes

- Use this in line with Buffer's terms and each social platform's rules on running multiple accounts.
- Built from Buffer's public GraphQL API docs (api.buffer.com, uploads.buffer.com); not yet tested against live keys, so do a dry run and a single test post first.
