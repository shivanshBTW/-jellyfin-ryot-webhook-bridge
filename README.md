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

- `MarkPlayed` + `Movie`: searches Ryot for the movie and marks it completed.
- `MarkPlayed` + `Episode`: searches Ryot for the show and marks the specific season/episode completed.
- `MarkUnplayed`: logs the event and returns a safe ignored response. Ryot history deletion is intentionally not implemented.
- Unsupported notification types or item types return a clear error.
- The server only binds to `127.0.0.1`.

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
  --data "{\"NotificationType\":\"MarkPlayed\",\"NotificationUsername\":\"example-user\",\"UserId\":\"00000000-0000-0000-0000-000000000000\",\"Item\":{\"Id\":\"00000000-0000-0000-0000-000000000001\",\"Name\":\"Avatar\",\"Type\":\"Movie\",\"ProductionYear\":\"2009\",\"ProviderIds\":{\"Tmdb\":\"19995\",\"Imdb\":\"tt0499549\",\"Tvdb\":\"\"}}}"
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
  --data "{\"NotificationType\":\"MarkUnplayed\",\"NotificationUsername\":\"example-user\",\"Item\":{\"Name\":\"Avatar\",\"Type\":\"Movie\",\"ProviderIds\":{\"Tmdb\":\"19995\"}}}"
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

Create a second Generic Destination only for manual watched/unwatched events:

- URL: `http://localhost:8787/jellyfin-markplayed`
- Events: `MarkPlayed`, `MarkUnplayed`

Use this JSON template:

```json
{
  "NotificationType": "{{NotificationType}}",
  "ServerName": "{{ServerName}}",
  "ServerUrl": "{{ServerUrl}}",
  "NotificationUsername": "{{NotificationUsername}}",
  "UserId": "{{UserId}}",
  "ClientName": "{{ClientName}}",
  "DeviceName": "{{DeviceName}}",
  "Item": {
    "Id": "{{ItemId}}",
    "Name": "{{Name}}",
    "Type": "{{ItemType}}",
    "ProductionYear": "{{Year}}",
    "SeriesName": "{{SeriesName}}",
    "SeriesId": "{{SeriesId}}",
    "ParentIndexNumber": "{{SeasonNumber}}",
    "IndexNumber": "{{EpisodeNumber}}",
    "ProviderIds": {
      "Tmdb": "{{Provider_tmdb}}",
      "Imdb": "{{Provider_imdb}}",
      "Tvdb": "{{Provider_tvdb}}"
    }
  }
}
```

Values may arrive as empty strings. The bridge converts empty strings to `undefined` internally and converts `ProductionYear`, `ParentIndexNumber`, and `IndexNumber` to numbers.

For episodes, `ParentIndexNumber` is used as the season number and `IndexNumber` is used as the episode number.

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

Ryot search responses can vary by version. This bridge first expects `metadataSearch` to return committed metadata IDs in `items`. If Ryot returns object-shaped search items instead, the bridge tries to extract a matching TMDB/title/year result and uses Ryot's older `commitMetadata` fallback to obtain a metadata ID.

If Ryot returns only a cache/search ID and no resolvable metadata ID, the bridge logs the raw response and returns a clear error.
