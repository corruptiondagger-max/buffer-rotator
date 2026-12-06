---
name: rotate-videos
description: This skill should be used when the user wants to post videos across multiple Buffer accounts in rotation, e.g. "post these videos across my Buffer accounts", "rotate these clips through my accounts", "post the videos in my spreadsheet", "queue this list of videos", "/rotate-videos". It reads a list of video links and captions (CSV, spreadsheet or pasted) and sends one video to each account in turn.
---

# Rotate videos across Buffer accounts

Post a list of videos so that each video goes to the next Buffer account in the rotation (video 1 → account A, video 2 → account B, video 3 → account C, then back to A). Use the `buffer-rotator` connector tools: `list_accounts`, `preview_rotation`, `post_video`, `set_next_account`, `rotation_history`.

## 1. Check setup

Call `list_accounts`.
- If it reports that no accounts are set up, or keys are placeholders, switch to the `setup-buffer-accounts` skill.
- Note any account with an error, a disconnected channel, or a paused queue, and tell the user before posting.

## 2. Load the video list

Accept a CSV/TSV/XLSX file, a spreadsheet the user attached, or a pasted list. Expected columns (case-insensitive, extra columns ignored):

| Column | Required | Notes |
|---|---|---|
| `video_url` (or `url`, `link`, `video`) | yes, unless `file_path` given | Direct public download link to the video file |
| `file_path` | optional | Path on this computer, up to 100 MB |
| `caption` (or `text`, `description`) | optional | Post text |
| `title` | optional | Used for TikTok/YouTube |
| `account` | optional | Force a specific account label for that row (rotation not advanced) |

For an `.xlsx` file, read it with a short script. Skip blank rows. See `references/video-links.md` to check and fix links before posting.

Fix common link problems automatically and tell the user what changed:
- Dropbox `?dl=0` → `?dl=1`
- Google Drive `/file/d/<ID>/view` → `https://drive.google.com/uc?export=download&id=<ID>` (warn that Drive links over ~100 MB often fail; suggest another host)
Flag links that point to a web page (YouTube watch pages, TikTok links, Instagram links) — these cannot be posted.

## 3. Show the plan and confirm

Call `preview_rotation` with `count` = number of videos. Show the user a short table: row number, video (file name), caption (first ~40 characters), account. Mention:
- Posts go into each account's Buffer queue by default (its own posting schedule). Offer "post now" or specific times only if the user asked.
- Buffer's free plan holds 10 scheduled posts per account; if a queue is full, the next account is tried automatically.

Ask for a clear yes before posting — these publish to real social accounts and can't be unsent.

## 4. Post

For each row, in order, call `post_video` with `videoUrl` (or `filePath`), `caption`, `title`, and `account` if the row forced one. Default `mode` is `addToQueue`. Post one at a time and wait for each result.

- If a result has `skipped` entries, note which account failed and why.
- If a result has `ok: false`, stop and ask the user how to proceed rather than retrying the whole batch.
- Buffer allows about 30 uploads per minute; for batches over 25, pause ~60 seconds between every 25 posts.

## 5. Report

Finish with a compact summary: how many posted, per-account counts, any failures with the reason, and which account is next in the rotation. For a list longer than ~10, offer the results as a CSV (row, account, post ID, status).

## Other requests

- "Start the rotation from <account>" → `set_next_account`.
- "What did I post / where did it go?" → `rotation_history`.
- "Test it" → `post_video` with `dryRun: true`.
