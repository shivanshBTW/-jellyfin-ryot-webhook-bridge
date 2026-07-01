export type JellyfinNotificationType = "MarkPlayed" | "MarkUnplayed";

export type JellyfinItemType = "Movie" | "Episode";

export type ProviderIds = {
  Tmdb?: string;
  Imdb?: string;
  Tvdb?: string;
};

export type JellyfinWebhook = {
  NotificationType: JellyfinNotificationType;
  ServerName?: string;
  ServerUrl?: string;
  NotificationUsername?: string;
  UserId?: string;
  ClientName?: string;
  DeviceName?: string;
  Item: {
    Id?: string;
    Name?: string;
    Type: string;
    ProductionYear?: number;
    SeriesName?: string;
    SeriesId?: string;
    ParentIndexNumber?: number;
    IndexNumber?: number;
    ProviderIds: ProviderIds;
  };
};

export type RyotLot = "MOVIE" | "SHOW";

export type RyotSearchTarget = {
  lot: RyotLot;
  title: string;
  year?: number;
  tmdbId?: string;
};

export type CompletedProgressInput = {
  metadataId: string;
  timestamp: string;
  showSeasonNumber?: number;
  showEpisodeNumber?: number;
};
