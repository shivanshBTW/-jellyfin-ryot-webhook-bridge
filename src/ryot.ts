import type { CompletedProgressInput, RyotSearchTarget } from "./types";
import { compactJson, HttpError, logInfo, logWarn } from "./util";

type RyotClientOptions = {
  baseUrl: string;
  authHeader: string;
};

type GraphQLResponse<T> = {
  data?: T;
  errors?: Array<{ message?: string; [key: string]: unknown }>;
};

type SearchAttempt = {
  raw: unknown;
  source: string;
  lot: string;
};

type RyotMetadataDetails = {
  id: string;
  title: string;
  lot: string;
  identifier: string;
  source: string;
  publishYear?: number | null;
};

const metadataSearchQuery = `
  query MetadataSearch($input: MetadataSearchInput!) {
    metadataSearch(input: $input) {
      cacheId
      response {
        items
        details {
          nextPage
        }
      }
    }
  }
`;

const metadataDetailsQuery = `
  query MetadataDetails($metadataId: String!) {
    metadataDetails(metadataId: $metadataId) {
      response {
        id
        title
        lot
        identifier
        source
        publishYear
      }
    }
  }
`;

const completedProgressMutation = `
  mutation DeployBulkMetadataProgressUpdate($input: [MetadataProgressUpdateInput!]!) {
    deployBulkMetadataProgressUpdate(input: $input)
  }
`;

export class RyotClient {
  private readonly endpoint: string;

  constructor(private readonly options: RyotClientOptions) {
    this.endpoint = `${options.baseUrl.replace(/\/+$/, "")}/backend/graphql`;
  }

  async resolveMetadataId(target: RyotSearchTarget): Promise<string> {
    const search = await this.searchMetadata(target);
    logInfo("Ryot metadataSearch raw response", compactJson(search.raw));

    const directIds = findStringArraysByKey(search.raw, "items").flat();
    if (directIds.length > 0) {
      return this.resolveFromCandidateIds(target, directIds);
    }

    const candidates = collectObjects(search.raw).filter(isSearchCandidate);
    const selected = selectBestCandidate(candidates, target);
    if (selected) {
      const metadataId = pickString(selected, ["metadataId", "metadata_id", "id"]);
      if (metadataId) {
        logInfo("Resolved Ryot metadata ID from object-shaped search result", {
          metadataId,
          searchedTitle: target.title,
          source: search.source,
        });
        return metadataId;
      }

      const externalIdentifier = pickString(selected, [
        "identifier",
        "sourceIdentifier",
        "source_id",
        "externalId",
      ]);
      if (externalIdentifier) {
        if (target.tmdbId && externalIdentifier !== target.tmdbId) {
          throw new HttpError(502, "Search result did not match Jellyfin TMDB ID", {
            title: target.title,
            tmdbId: target.tmdbId,
            externalIdentifier,
          });
        }
        throw new HttpError(
          502,
          "Ryot returned an external identifier without a metadata ID",
          selected,
        );
      }
    }

    if (looksCacheOnly(search.raw)) {
      throw new HttpError(
        502,
        "Ryot metadataSearch returned a cache-only response and no metadata ID could be resolved",
        search.raw,
      );
    }

    throw new HttpError(404, "Unable to resolve Ryot metadata ID from search response", search.raw);
  }

  async markCompleted(input: CompletedProgressInput): Promise<boolean> {
    const finishedOnDate: Record<string, unknown> = {
      timestamp: input.timestamp,
    };

    if (input.showSeasonNumber !== undefined) {
      finishedOnDate.showSeasonNumber = input.showSeasonNumber;
    }
    if (input.showEpisodeNumber !== undefined) {
      finishedOnDate.showEpisodeNumber = input.showEpisodeNumber;
    }

    const variables = {
      input: [
        {
          metadataId: input.metadataId,
          change: {
            createNewCompleted: {
              finishedOnDate,
            },
          },
        },
      ],
    };

    const data = await this.graphql<{ deployBulkMetadataProgressUpdate: boolean }>(
      completedProgressMutation,
      variables,
    );
    return data.deployBulkMetadataProgressUpdate;
  }

  private async searchMetadata(target: RyotSearchTarget): Promise<SearchAttempt> {
    const lotCandidates =
      target.lot === "MOVIE" ? ["MOVIE", "Movie"] : ["SHOW", "Show"];
    const sourceCandidates = ["TMDB", "Tmdb"];
    const errors: string[] = [];

    for (const lot of lotCandidates) {
      for (const source of sourceCandidates) {
        try {
          const data = await this.graphql<Record<string, unknown>>(metadataSearchQuery, {
            input: {
              lot,
              source,
              search: {
                query: target.title,
                take: 5,
              },
            },
          });
          return { raw: data, source, lot };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const details = error instanceof HttpError ? error.details : undefined;
          errors.push(`${lot}/${source}: ${message} ${formatErrorDetails(details)}`);
          logWarn("Ryot metadataSearch attempt failed", {
            lot,
            source,
            message,
            details,
          });
        }
      }
    }

    throw new HttpError(502, "All Ryot metadataSearch attempts failed", errors);
  }

  private async resolveFromCandidateIds(
    target: RyotSearchTarget,
    candidateIds: string[],
  ): Promise<string> {
    const inspected: RyotMetadataDetails[] = [];

    for (const metadataId of candidateIds) {
      const details = await this.getMetadataDetails(metadataId);
      inspected.push(details);

      if (target.tmdbId) {
        if (
          details.source.toUpperCase() === "TMDB" &&
          details.identifier === target.tmdbId &&
          details.lot.toUpperCase() === target.lot
        ) {
          logInfo("Resolved Ryot metadata ID by verified TMDB match", {
            metadataId: details.id,
            title: details.title,
            source: details.source,
            identifier: details.identifier,
          });
          return details.id;
        }
        continue;
      }

      if (metadataDetailsMatchesTitle(details, target)) {
        logInfo("Resolved Ryot metadata ID by title/year match", {
          metadataId: details.id,
          title: details.title,
          publishYear: details.publishYear,
        });
        return details.id;
      }
    }

    if (!target.tmdbId) {
      const exactTitleMatches = inspected.filter(
        (details) =>
          details.source.toUpperCase() === "TMDB" &&
          details.lot.toUpperCase() === target.lot &&
          normalizeTitle(details.title) === normalizeTitle(target.title),
      );
      const exactTitleYearMatches = exactTitleMatches.filter(
        (details) => target.year !== undefined && details.publishYear === target.year,
      );
      const selected =
        exactTitleYearMatches.length === 1
          ? exactTitleYearMatches[0]
          : exactTitleMatches.length === 1
            ? exactTitleMatches[0]
            : undefined;

      if (selected) {
        logInfo("Resolved Ryot metadata ID by single exact title match", {
          metadataId: selected.id,
          title: selected.title,
          source: selected.source,
          identifier: selected.identifier,
          publishYear: selected.publishYear,
        });
        return selected.id;
      }
    }

    throw new HttpError(404, "Unable to verify a matching Ryot metadata ID", {
      title: target.title,
      tmdbId: target.tmdbId,
      candidateIds,
      inspected,
    });
  }

  private async getMetadataDetails(metadataId: string): Promise<RyotMetadataDetails> {
    const data = await this.graphql<{
      metadataDetails: { response: RyotMetadataDetails };
    }>(metadataDetailsQuery, { metadataId });

    return data.metadataDetails.response;
  }

  private async graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const response = await fetch(this.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: this.options.authHeader,
      },
      body: JSON.stringify({ query, variables }),
    });

    const text = await response.text();
    let body: GraphQLResponse<T>;
    try {
      body = JSON.parse(text) as GraphQLResponse<T>;
    } catch {
      throw new HttpError(502, "Ryot returned a non-JSON response", {
        status: response.status,
        body: text,
      });
    }

    if (!response.ok) {
      throw new HttpError(502, "Ryot GraphQL HTTP request failed", {
        status: response.status,
        body,
      });
    }

    if (body.errors?.length) {
      throw new HttpError(502, "Ryot GraphQL returned errors", body.errors);
    }

    if (!body.data) {
      throw new HttpError(502, "Ryot GraphQL response did not include data", body);
    }

    return body.data;
  }
}

function findStringArraysByKey(value: unknown, key: string): string[][] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => findStringArraysByKey(item, key));
  }
  if (!isRecord(value)) return [];

  const matches: string[][] = [];
  const direct = value[key];
  if (Array.isArray(direct) && direct.every((item) => typeof item === "string")) {
    matches.push(direct);
  }

  for (const nested of Object.values(value)) {
    matches.push(...findStringArraysByKey(nested, key));
  }

  return matches;
}

function collectObjects(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value.flatMap(collectObjects);
  if (!isRecord(value)) return [];
  return [value, ...Object.values(value).flatMap(collectObjects)];
}

function isSearchCandidate(value: Record<string, unknown>): boolean {
  return Boolean(
    pickString(value, ["metadataId", "metadata_id", "id", "identifier"]) ||
      pickString(value, ["title", "name"]),
  );
}

function selectBestCandidate(
  candidates: Array<Record<string, unknown>>,
  target: RyotSearchTarget,
): Record<string, unknown> | undefined {
  let best: { candidate: Record<string, unknown>; score: number } | undefined;

  for (const candidate of candidates) {
    const score = scoreCandidate(candidate, target);
    if (score <= 0) continue;
    if (!best || score > best.score) best = { candidate, score };
  }

  return best?.candidate;
}

function scoreCandidate(candidate: Record<string, unknown>, target: RyotSearchTarget): number {
  let score = 0;
  const title = pickString(candidate, ["title", "name"]);
  const year = pickNumber(candidate, ["publishYear", "publish_year", "year"]);
  const lot = pickString(candidate, ["lot"]);
  const source = pickString(candidate, ["source"]);

  if (target.tmdbId && objectContainsString(candidate, target.tmdbId)) score += 100;
  if (title && normalizeTitle(title) === normalizeTitle(target.title)) score += 25;
  if (target.year !== undefined && year === target.year) score += 10;
  if (lot && lot.toUpperCase() === target.lot) score += 5;
  if (source && source.toUpperCase() === "TMDB") score += 5;
  if (pickString(candidate, ["metadataId", "metadata_id", "id"])) score += 2;
  if (pickString(candidate, ["identifier"])) score += 1;

  return score;
}

function metadataDetailsMatchesTitle(
  details: RyotMetadataDetails,
  target: RyotSearchTarget,
): boolean {
  if (details.lot.toUpperCase() !== target.lot) return false;
  if (normalizeTitle(details.title) !== normalizeTitle(target.title)) return false;
  if (target.year !== undefined && details.publishYear !== target.year) return false;
  return true;
}

function looksCacheOnly(value: unknown): boolean {
  if (!isRecord(value) && !Array.isArray(value)) return false;
  const json = JSON.stringify(value).toLowerCase();
  return (json.includes("cacheid") || json.includes("searchid")) && !json.includes("metadataid");
}

function pickString(value: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const item = value[key];
    if (typeof item === "string" && item.trim()) return item.trim();
  }
  return undefined;
}

function pickNumber(value: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const item = value[key];
    if (typeof item === "number" && Number.isFinite(item)) return item;
  }
  return undefined;
}

function objectContainsString(value: unknown, needle: string): boolean {
  if (typeof value === "string") return value === needle;
  if (Array.isArray(value)) return value.some((item) => objectContainsString(item, needle));
  if (!isRecord(value)) return false;
  return Object.values(value).some((item) => objectContainsString(item, needle));
}

function normalizeTitle(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function formatErrorDetails(details: unknown): string {
  if (!details) return "";
  if (Array.isArray(details)) {
    return details
      .map((detail) => {
        if (isRecord(detail) && typeof detail.message === "string") {
          return detail.message;
        }
        return JSON.stringify(detail);
      })
      .join("; ");
  }
  return JSON.stringify(details);
}
