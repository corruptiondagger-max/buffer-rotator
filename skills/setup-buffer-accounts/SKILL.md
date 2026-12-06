---
name: setup-buffer-accounts
description: This skill should be used when the user wants to add, remove or change the Buffer accounts used for video rotation, e.g. "set up my Buffer accounts", "add another Buffer account", "remove an account from the rotation", "my Buffer key isn't working", or when list_accounts reports that no accounts are configured.
---

# Set up Buffer accounts for rotation

The rotation connector keeps one API key per Buffer login in a file on the user's computer: `~/.buffer-rotator/accounts.json`. Keys never go into the plugin itself.

## File format

```json
{
  "accounts": [
    { "label": "Main", "apiKey": "…", "service": "tiktok" },
    { "label": "Second", "apiKey": "…", "service": "tiktok" },
    { "label": "Third", "apiKey": "…", "channelId": "optional exact channel id", "enabled": true }
  ]
}
```

- `label` – the name shown in plans and reports. Rotation follows the order in this list.
- `apiKey` – the Buffer API key for that login. Alternatively `apiKeyEnv` names an environment variable holding it.
- `service` – optional; which kind of channel to post to (tiktok, instagram, youtube, facebook…). Without it, the first connected video-capable channel is used.
- `channelId` – optional; pin to one exact channel (get IDs from `list_accounts`).
- `organizationId` – optional; only needed if a login has several Buffer organizations.
- `enabled: false` – temporarily take an account out of the rotation.

## Steps

1. Call `list_accounts`. If the file didn't exist, the connector creates a template and says where.
2. Tell the user how to get a key for each Buffer login: log in to that Buffer account → profile icon (bottom left) → Settings → API → create a key. Each login has its own key.
3. Ask the user to paste their keys into the file themselves (open it in a text editor) rather than into the chat. If they paste a key into the chat anyway, write it into the file for them, and don't repeat it back.
   - If this session can reach their computer, write the file there; otherwise give them the exact file contents to save.
4. Call `list_accounts` again and confirm every account shows its organization and the channel it will post to. Report any errors in plain language (e.g. invalid key → create a new key; no channel → connect TikTok in that Buffer account).
5. Mention the rotation order and offer a dry run (`post_video` with `dryRun: true`).
