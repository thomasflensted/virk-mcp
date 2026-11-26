export type Index = "virksomhed" | "produktionsenhed" | "deltager" | "offentliggoerelser";

const INDEX_PATHS: Record<Index, string> = {
  virksomhed: "/cvr-permanent/virksomhed/_search",
  produktionsenhed: "/cvr-permanent/produktionsenhed/_search",
  deltager: "/cvr-permanent/deltager/_search",
  offentliggoerelser: "/offentliggoerelser/_search",
};

export interface CvrClientOptions {
  baseUrl?: string;
  username?: string;
  password?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface SearchHit<T = unknown> {
  _id: string;
  _source: T;
}

export interface SearchResult<T = unknown> {
  total: number;
  hits: SearchHit<T>[];
  aggregations?: unknown;
}

export class CvrError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

/** Thin read-only client for Erhvervsstyrelsen's CVR "system-til-system" Elasticsearch endpoint. */
export class CvrClient {
  private readonly baseUrl: string;
  private readonly authHeader?: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: CvrClientOptions = {}) {
    this.baseUrl = (opts.baseUrl ?? "http://distribution.virk.dk").replace(/\/$/, "");
    if (opts.username && opts.password) {
      this.authHeader = "Basic " + Buffer.from(`${opts.username}:${opts.password}`).toString("base64");
    }
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  get hasCredentials(): boolean {
    return this.authHeader !== undefined;
  }

  async search<T = unknown>(index: Index, body: Record<string, unknown>): Promise<SearchResult<T>> {
    if (index !== "offentliggoerelser" && !this.authHeader) {
      throw new CvrError(
        "CVR credentials missing. Set CVR_USERNAME and CVR_PASSWORD (request access from Erhvervsstyrelsen via virk.dk).",
      );
    }
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.authHeader) headers.Authorization = this.authHeader;

    const res = await this.fetchImpl(this.baseUrl + INDEX_PATHS[index], {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      const hint = res.status === 401 || res.status === 403 ? " (check CVR_USERNAME/CVR_PASSWORD)" : "";
      throw new CvrError(`CVR request failed with HTTP ${res.status}${hint}: ${text.slice(0, 500)}`, res.status);
    }

    const json = (await res.json()) as {
      hits?: { total?: number | { value: number }; hits?: SearchHit<T>[] };
      aggregations?: unknown;
    };
    const total = json.hits?.total;
    return {
      total: typeof total === "number" ? total : (total?.value ?? 0),
      hits: json.hits?.hits ?? [],
      aggregations: json.aggregations,
    };
  }
}
