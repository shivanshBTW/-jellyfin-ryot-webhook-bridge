import 'dotenv/config';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { assertSupportedItemType, parseJellyfinWebhook } from './jellyfin';
import { RyotClient } from './ryot';
import { HttpError, logError, logInfo, logWarn } from './util';

const SERVICE_NAME = 'ryot-jellyfin-bridge';

const config = loadConfig();
const ryot = new RyotClient({
  baseUrl: config.ryotBaseUrl,
  authHeader: config.ryotAuthHeader,
});

const app = express();
app.use(
  express.json({
    limit: '1mb',
    type: ['application/json', 'application/*+json'],
  }),
);
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(express.text({ limit: '1mb', type: '*/*' }));

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: SERVICE_NAME });
});

app.post(
  '/jellyfin-markplayed',
  asyncHandler(async (req, res) => {
    const payload = parseJellyfinWebhook(normalizeWebhookBody(req.body));
    const item = payload.Item;

    logInfo('Received Jellyfin webhook', {
      notificationType: payload.NotificationType,
      username: payload.NotificationUsername,
      itemType: item.Type,
      title: item.Name,
      seriesName: item.SeriesName,
      season: item.ParentIndexNumber,
      episode: item.IndexNumber,
      tmdb: item.ProviderIds.Tmdb,
    });

    if (payload.NotificationType === 'MarkUnplayed') {
      logInfo('Ignoring MarkUnplayed event by design', {
        title: item.Name,
        itemType: item.Type,
      });
      res.json({
        ok: true,
        action: 'ignored_mark_unplayed',
        reason: 'Ryot history deletion is intentionally not implemented',
      });
      return;
    }

    assertSupportedItemType(item.Type);

    if (item.Type === 'Movie') {
      const title = requireString(item.Name, 'Movie title is missing');
      const metadataId = await ryot.resolveMetadataId({
        lot: 'MOVIE',
        title,
        year: item.ProductionYear,
        tmdbId: item.ProviderIds.Tmdb,
      });
      const ryotResult = await ryot.markCompleted({
        metadataId,
        timestamp: new Date().toISOString(),
      });

      logInfo('Marked Ryot movie completed', {
        title,
        metadataId,
        ryotResult,
      });

      res.json({
        ok: true,
        action: 'marked_completed',
        itemType: 'Movie',
        title,
        metadataId,
        ryotResult,
      });
      return;
    }

    const title = requireString(
      item.SeriesName ?? item.Name,
      'Episode series title is missing',
    );
    const seasonNumber = requireNumber(
      item.ParentIndexNumber,
      'Episode season number is missing',
    );
    const episodeNumber = requireNumber(
      item.IndexNumber,
      'Episode number is missing',
    );

    const metadataId = await ryot.resolveMetadataId({
      lot: 'SHOW',
      title,
      year: item.ProductionYear,
      tmdbId: item.ProviderIds.Tmdb,
    });
    const ryotResult = await ryot.markCompleted({
      metadataId,
      timestamp: new Date().toISOString(),
      showSeasonNumber: seasonNumber,
      showEpisodeNumber: episodeNumber,
    });

    logInfo('Marked Ryot episode completed', {
      title,
      seasonNumber,
      episodeNumber,
      metadataId,
      ryotResult,
    });

    res.json({
      ok: true,
      action: 'marked_completed',
      itemType: 'Episode',
      title,
      seasonNumber,
      episodeNumber,
      metadataId,
      ryotResult,
    });
  }),
);

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof HttpError) {
    logWarn(error.message, error.details);
    res.status(error.status).json({
      ok: false,
      error: error.message,
      details: error.details,
    });
    return;
  }

  logError('Unhandled request error', error);
  res.status(500).json({
    ok: false,
    error: 'Internal server error',
  });
});

app.listen(config.port, config.host, () => {
  logInfo(`${SERVICE_NAME} listening`, {
    url: `http://${config.host}:${config.port}`,
    ryotBaseUrl: config.ryotBaseUrl,
  });
});

function loadConfig(): {
  ryotBaseUrl: string;
  ryotAuthHeader: string;
  host: string;
  port: number;
} {
  const ryotBaseUrl = process.env.RYOT_BASE_URL?.trim();
  const ryotAuthHeader = process.env.RYOT_AUTH_HEADER?.trim();
  const host = process.env.HOST?.trim() || '127.0.0.1';
  const portRaw = process.env.PORT?.trim() || '8787';
  const port = Number(portRaw);

  if (!ryotBaseUrl) {
    throw new Error('RYOT_BASE_URL is required');
  }
  if (!ryotAuthHeader) {
    throw new Error('RYOT_AUTH_HEADER is required');
  }
  if (host !== '127.0.0.1') {
    throw new Error(
      'HOST must be 127.0.0.1. Refusing to bind this bridge publicly.',
    );
  }
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`PORT must be a valid TCP port. Received: ${portRaw}`);
  }

  return { ryotBaseUrl, ryotAuthHeader, host, port };
}

function asyncHandler(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req, res, next).catch(next);
  };
}

function normalizeWebhookBody(body: unknown): unknown {
  if (typeof body === 'string') {
    return parseJsonString(body) ?? body;
  }

  if (Buffer.isBuffer(body)) {
    const text = body.toString('utf8');
    return parseJsonString(text) ?? text;
  }

  if (isRecord(body)) {
    for (const key of ['payload', 'body', 'json', 'data']) {
      const value = body[key];
      if (typeof value === 'string') {
        const parsed = parseJsonString(value);
        if (parsed !== undefined) return parsed;
      }
    }

    const keys = Object.keys(body);
    if (keys.length === 1) {
      const parsedKey = parseJsonString(keys[0]);
      if (parsedKey !== undefined) return parsedKey;
    }
  }

  return body;
}

function parseJsonString(value: string): unknown | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;

  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function requireString(value: string | undefined, message: string): string {
  if (!value) throw new HttpError(400, message);
  return value;
}

function requireNumber(value: number | undefined, message: string): number {
  if (value === undefined) throw new HttpError(400, message);
  return value;
}
