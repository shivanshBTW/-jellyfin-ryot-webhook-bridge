import { z } from "zod";
import type { JellyfinWebhook } from "./types";
import { cleanString, HttpError, parseOptionalNumber } from "./util";

const payloadSchema = z
  .object({
    NotificationType: z.unknown().optional(),
    Event: z.unknown().optional(),
    ServerName: z.unknown().optional(),
    ServerUrl: z.unknown().optional(),
    NotificationUsername: z.unknown().optional(),
    UserId: z.unknown().optional(),
    ClientName: z.unknown().optional(),
    DeviceName: z.unknown().optional(),
    User: z.unknown().optional(),
    Server: z.unknown().optional(),
    Item: z
      .object({
        Id: z.unknown().optional(),
        Name: z.unknown().optional(),
        Type: z.string(),
        ProductionYear: z.unknown().optional(),
        SeriesName: z.unknown().optional(),
        SeriesId: z.unknown().optional(),
        ParentIndexNumber: z.unknown().optional(),
        IndexNumber: z.unknown().optional(),
        ProviderIds: z
          .object({
            Tmdb: z.unknown().optional(),
            TMDb: z.unknown().optional(),
            TMDB: z.unknown().optional(),
            tmdb: z.unknown().optional(),
            Imdb: z.unknown().optional(),
            IMDb: z.unknown().optional(),
            IMDB: z.unknown().optional(),
            imdb: z.unknown().optional(),
            Tvdb: z.unknown().optional(),
            TVDb: z.unknown().optional(),
            TVDB: z.unknown().optional(),
            tvdb: z.unknown().optional(),
          })
          .passthrough()
          .optional(),
        SeriesProviderIds: z.unknown().optional(),
        Series: z.unknown().optional(),
        Show: z.unknown().optional(),
        UserData: z.unknown().optional(),
      })
      .passthrough(),
  })
  .passthrough();

export function parseJellyfinWebhook(payload: unknown): JellyfinWebhook {
  const parsed = payloadSchema.safeParse(payload);
  if (!parsed.success) {
    throw new HttpError(400, "Invalid Jellyfin webhook payload", {
      ...parsed.error.flatten(),
      received: summarizePayload(payload),
    });
  }

  const raw = parsed.data;
  const notificationType = normalizeNotificationType(raw.NotificationType ?? raw.Event, raw.Item);
  if (!notificationType) {
    throw new HttpError(400, "Unsupported or missing notification type", {
      notificationType: summarizeEvent(raw.NotificationType ?? raw.Event),
      itemUserData: summarizePayload(readRecord(raw.Item.UserData)),
    });
  }

  const rawRecord = raw as Record<string, unknown>;
  const providerIds = readRecord(raw.Item.ProviderIds) ?? {};
  const itemSeries = readRecord(raw.Item.Series);
  const itemShow = readRecord(raw.Item.Show);
  const seriesProviderIds =
    readRecord(raw.Item.SeriesProviderIds) ??
    readRecord(rawRecord.SeriesProviderIds) ??
    readRecord(itemSeries?.ProviderIds) ??
    readRecord(itemShow?.ProviderIds);
  const user = readRecord(raw.User);
  const server = readRecord(raw.Server);
  const isEpisode = raw.Item.Type === "Episode";

  return {
    NotificationType: notificationType,
    ServerName: cleanString(raw.ServerName) ?? cleanString(server?.Name),
    ServerUrl: cleanString(raw.ServerUrl) ?? cleanString(server?.Url),
    NotificationUsername:
      cleanString(raw.NotificationUsername) ??
      cleanString(user?.Name) ??
      cleanString(user?.Username),
    UserId: cleanString(raw.UserId) ?? cleanString(user?.Id),
    ClientName: cleanString(raw.ClientName),
    DeviceName: cleanString(raw.DeviceName),
    Item: {
      Id: cleanString(raw.Item.Id),
      Name: cleanString(raw.Item.Name),
      Type: raw.Item.Type,
      ProductionYear: parseOptionalNumber(raw.Item.ProductionYear),
      SeriesName: cleanString(raw.Item.SeriesName),
      SeriesId: cleanString(raw.Item.SeriesId),
      ParentIndexNumber: parseOptionalNumber(raw.Item.ParentIndexNumber),
      IndexNumber: parseOptionalNumber(raw.Item.IndexNumber),
      ProviderIds: {
        Tmdb:
          readProviderId(providerIds, ["Tmdb", "TMDb", "TMDB", "tmdb"]) ??
          (isEpisode ? readProviderId(seriesProviderIds, ["Tmdb", "TMDb", "TMDB", "tmdb"]) : undefined),
        Imdb:
          readProviderId(providerIds, ["Imdb", "IMDb", "IMDB", "imdb"]) ??
          (isEpisode ? readProviderId(seriesProviderIds, ["Imdb", "IMDb", "IMDB", "imdb"]) : undefined),
        Tvdb:
          readProviderId(providerIds, ["Tvdb", "TVDb", "TVDB", "tvdb"]) ??
          (isEpisode ? readProviderId(seriesProviderIds, ["Tvdb", "TVDb", "TVDB", "tvdb"]) : undefined),
      },
    },
  };
}

export function assertSupportedItemType(itemType: string): asserts itemType is "Movie" | "Episode" {
  if (itemType !== "Movie" && itemType !== "Episode") {
    throw new HttpError(400, "Unsupported item type", { itemType });
  }
}

function normalizeNotificationType(
  notificationTypeOrEvent: unknown,
  item: Record<string, unknown> & { UserData?: unknown },
): "MarkPlayed" | "MarkUnplayed" | undefined {
  const eventText = eventToText(notificationTypeOrEvent);
  const normalizedEvent = eventText.toLowerCase().replace(/[^a-z0-9]/g, "");

  if (normalizedEvent.includes("markunplayed")) return "MarkUnplayed";
  if (normalizedEvent.includes("markplayed")) return "MarkPlayed";

  const userData = readRecord(item.UserData);
  const played =
    readBoolean(userData?.Played) ??
    readBoolean(userData?.IsPlayed) ??
    readBoolean(userData?.played) ??
    readBoolean(userData?.isPlayed) ??
    readBoolean(item.Played) ??
    readBoolean(item.IsPlayed) ??
    readBoolean(item.played) ??
    readBoolean(item.isPlayed);

  if (played === true) return "MarkPlayed";
  if (played === false) return "MarkUnplayed";

  return undefined;
}

function eventToText(value: unknown): string {
  if (typeof value === "string") return value;
  const record = readRecord(value);
  if (!record) return "";

  return [
    record.NotificationType,
    record.Name,
    record.Type,
    record.Event,
    record.EventType,
    record.Action,
  ]
    .map((item) => (typeof item === "string" ? item : undefined))
    .filter(Boolean)
    .join(" ");
}

function readBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === "true") return true;
  if (normalized === "false") return false;
  return undefined;
}

function readRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

function readProviderId(
  providerIds: Record<string, unknown> | undefined,
  keys: string[],
): string | undefined {
  if (!providerIds) return undefined;

  for (const key of keys) {
    const value = cleanString(providerIds[key]);
    if (value) return value;
  }

  return undefined;
}

function summarizeEvent(value: unknown): unknown {
  if (typeof value === "string") return value;
  return summarizePayload(value);
}

function summarizePayload(payload: unknown): unknown {
  if (typeof payload === "string") {
    return {
      type: "string",
      length: payload.length,
      startsWith: payload.slice(0, 120),
    };
  }

  if (typeof payload !== "object" || payload === null) {
    return { type: typeof payload };
  }

  if (Array.isArray(payload)) {
    return { type: "array", length: payload.length };
  }

  return {
    type: "object",
    keys: Object.keys(payload),
  };
}
