export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function cleanString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (/^\{\{.+\}\}$/.test(trimmed)) return undefined;
  return trimmed.length > 0 ? trimmed : undefined;
}

export function parseOptionalNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const cleaned = cleanString(value);
  if (!cleaned) return undefined;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function compactJson(value: unknown, maxLength = 4000): string {
  const json = JSON.stringify(value, null, 2);
  if (json.length <= maxLength) return json;
  return `${json.slice(0, maxLength)}... <truncated ${json.length - maxLength} chars>`;
}

export function logInfo(message: string, context?: unknown): void {
  if (context === undefined) {
    console.log(`[bridge] ${message}`);
    return;
  }
  console.log(`[bridge] ${message}`, context);
}

export function logWarn(message: string, context?: unknown): void {
  if (context === undefined) {
    console.warn(`[bridge] ${message}`);
    return;
  }
  console.warn(`[bridge] ${message}`, context);
}

export function logError(message: string, error: unknown): void {
  if (error instanceof Error) {
    console.error(`[bridge] ${message}: ${error.message}`, error);
    return;
  }
  console.error(`[bridge] ${message}`, error);
}
