# Ryot Jellyfin MarkPlayed Bridge

A small local-only Node.js bridge for Jellyfin manual watched/unwatched events.

Jellyfin Webhook sends `MarkPlayed` and `MarkUnplayed` events to this bridge:

```text
http://localhost:8787/jellyfin-markplayed
```

The bridge then uses the Ryot GraphQL API directly at:

```text
https://ryot.example.com/backend/graphql
```

Keep the official Ryot Jellyfin Sink separate for playback events:

- `PlaybackStart`
- `PlaybackProgress`
- `PlaybackStop`

Do not send playback events to this bridge. Do not send `MarkPlayed` to the official Ryot sink.

## Behavior

- `MarkPlayed` + `Movie`: searches Ryot, verifies the matching movie by TMDB ID when available, and marks it completed.
- `MarkPlayed` + `Episode`: searches Ryot, verifies the matching show by TMDB ID when available, and marks the specific season/episode completed.
- `MarkUnplayed`: logs the event and returns a safe ignored response. Ryot history deletion is intentionally not implemented.
- Unsupported notification types or item types return a clear error.
- The server only binds to `127.0.0.1`.

For safety, the bridge does not blindly trust the first Ryot search result. Current Ryot versions can return cached metadata ID lists from `metadataSearch`, so the bridge calls `metadataDetails` for each candidate and only accepts a result whose `source`, `identifier`, and media type match the Jellyfin payload.

`MarkUnplayed` is ignored because deleting Ryot history is destructive and ambiguous. Unwatching in Jellyfin could mean deleting one entry, all entries, only the latest entry, or an episode-specific entry. The bridge keeps this first version additive only.

## Setup

Install dependencies:

```powershell
npm install
```

Create `.env` from `.env.example`:

```powershell
Copy-Item .env.example .env
```

Edit `.env`:

```env
RYOT_BASE_URL=https://ryot.example.com
RYOT_AUTH_HEADER=Bearer <your_ryot_api_token>
PORT=8787
HOST=127.0.0.1
```

`RYOT_BASE_URL` and `RYOT_AUTH_HEADER` are required. Do not commit `.env`. Do not bind this service to `0.0.0.0`.

## Run

Development:

```powershell
npm run dev
```

Production build:

```powershell
npm run build
npm start
```

Health check:

```powershell
curl.exe -i "http://localhost:8787/health"
```

Expected response:

```json
{ "ok": true, "service": "ryot-jellyfin-bridge" }
```

## Test MarkPlayed

Windows PowerShell:

```powershell
curl.exe -i -X POST "http://localhost:8787/jellyfin-markplayed" `
  -H "Content-Type: application/json" `
  --data "{\"Event\":\"MarkPlayed\",\"User\":{\"Id\":\"00000000-0000-0000-0000-000000000000\",\"Name\":\"example-user\"},\"Server\":{\"Name\":\"Jellyfin\"},\"Item\":{\"Id\":\"00000000-0000-0000-0000-000000000001\",\"Name\":\"Avatar\",\"Type\":\"Movie\",\"ProductionYear\":\"2009\",\"ProviderIds\":{\"Tmdb\":\"19995\",\"Imdb\":\"tt0499549\",\"Tvdb\":\"\"},\"UserData\":{\"Played\":true}}}"
```

Example successful response:

```json
{
  "ok": true,
  "action": "marked_completed",
  "itemType": "Movie",
  "title": "Avatar",
  "metadataId": "...",
  "ryotResult": true
}
```

## Test MarkUnplayed

```powershell
curl.exe -i -X POST "http://localhost:8787/jellyfin-markplayed" `
  -H "Content-Type: application/json" `
  --data "{\"Event\":\"MarkUnplayed\",\"User\":{\"Name\":\"example-user\"},\"Server\":{\"Name\":\"Jellyfin\"},\"Item\":{\"Name\":\"Avatar\",\"Type\":\"Movie\",\"ProviderIds\":{\"Tmdb\":\"19995\"},\"UserData\":{\"Played\":false}}}"
```

Expected response:

```json
{
  "ok": true,
  "action": "ignored_mark_unplayed",
  "reason": "Ryot history deletion is intentionally not implemented"
}
```

## Jellyfin Webhook Configuration

This bridge is meant to be used alongside Ryot's official Jellyfin Sink setup. Follow Ryot's official Jellyfin Sink guide for playback tracking, using the Jellyfin webhook plugin with `Payload format => Default` and playback/progress events: [Jellyfin Sink | Ryot Documentation](https://docs.ryot.io/integrations/jellyfin-sink.html).

Create a separate webhook destination only for manual watched/unwatched events:

- URL: `http://localhost:8787/jellyfin-markplayed`
- Payload format: `Default`
- Events: `MarkPlayed`, `MarkUnplayed`
- Listen to events only for: your Jellyfin user

Keep the official Ryot Jellyfin Sink destination separate for `Play`, `Pause`, `Resume`, `Stop`, and `Progress`. Do not send playback/progress events to this bridge.

The bridge accepts the default Jellyfin webhook plugin payload shape with top-level `Event`, `Item`, `User`, and `Server` objects. It infers watched/unwatched from the event name or watched flags such as `Item.UserData.Played`, and it uses `ParentIndexNumber` / `IndexNumber` as the show season and episode numbers.

## PM2 on Windows

Install PM2 and Windows startup support:

```powershell
npm install -g pm2
npm install -g pm2-windows-startup
```

Build and start:

```powershell
npm install
npm run build
pm2 start dist/index.js --name ryot-jellyfin-bridge
pm2 save
pm2-startup install
```

Useful PM2 commands:

```powershell
pm2 status
pm2 logs ryot-jellyfin-bridge
pm2 restart ryot-jellyfin-bridge
pm2 stop ryot-jellyfin-bridge
pm2 delete ryot-jellyfin-bridge
```

## Notes

Ryot search responses can vary by version. This bridge supports the cached search response shape where `metadataSearch` returns candidate metadata IDs under `response.items`.

When Jellyfin provides a TMDB ID, the bridge verifies candidates through `metadataDetails` before updating progress. If no candidate matches the TMDB ID exactly, it fails safely instead of marking a guessed item watched.
