import { z } from "zod";
import type { JellyfinWebhook } from "./types";
import { cleanString, HttpError, parseOptionalNumber } from "./util";

const payloadSchema = z
  .object({
    NotificationType: z.string(),
    ServerName: z.unknown().optional(),
    ServerUrl: z.unknown().optional(),
    NotificationUsername: z.unknown().optional(),
    UserId: z.unknown().optional(),
    ClientName: z.unknown().optional(),
    DeviceName: z.unknown().optional(),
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
            Imdb: z.unknown().optional(),
            Tvdb: z.unknown().optional(),
          })
          .passthrough()
          .optional(),
      })
      .passthrough(),
  })
  .passthrough();

export function parseJellyfinWebhook(payload: unknown): JellyfinWebhook {
  const parsed = payloadSchema.safeParse(payload);
  if (!parsed.success) {
    throw new HttpError(400, "Invalid Jellyfin webhook payload", parsed.error.flatten());
  }

  const raw = parsed.data;
  if (raw.NotificationType !== "MarkPlayed" && raw.NotificationType !== "MarkUnplayed") {
    throw new HttpError(400, "Unsupported notification type", {
      NotificationType: raw.NotificationType,
    });
  }

  const providerIds = raw.Item.ProviderIds ?? {};

  return {
    NotificationType: raw.NotificationType,
    ServerName: cleanString(raw.ServerName),
    ServerUrl: cleanString(raw.ServerUrl),
    NotificationUsername: cleanString(raw.NotificationUsername),
    UserId: cleanString(raw.UserId),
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
        Tmdb: cleanString(providerIds.Tmdb),
        Imdb: cleanString(providerIds.Imdb),
        Tvdb: cleanString(providerIds.Tvdb),
      },
    },
  };
}

export function assertSupportedItemType(itemType: string): asserts itemType is "Movie" | "Episode" {
  if (itemType !== "Movie" && itemType !== "Episode") {
    throw new HttpError(400, "Unsupported item type", { itemType });
  }
}
