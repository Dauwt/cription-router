import type { AccountAppearance } from "./appearance";
// Thin client for the router's management API (/v8/management).
// The management key is kept in sessionStorage: it survives reloads but not closing the tab.

const KEY_STORAGE = "cription.managementKey";
export const UNAUTHORIZED_EVENT = "cription:unauthorized";

export const managementKey = {
  get: () => sessionStorage.getItem(KEY_STORAGE),
  set: (key: string) => sessionStorage.setItem(KEY_STORAGE, key),
  clear: () => sessionStorage.removeItem(KEY_STORAGE),
};

export class ApiError extends Error {
  readonly status: number;
  readonly retrySameRequest?: boolean;
  constructor(status: number, message: string, retrySameRequest?: boolean) {
    super(message);
    this.status = status;
    this.retrySameRequest = retrySameRequest;
  }
}

type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  /** Override the stored key, e.g. to verify a key before saving it. */
  key?: string;
  /** Skip the Authorization header entirely (public endpoints such as setup). */
  anonymous?: boolean;
};

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const key = options.key ?? managementKey.get();
  if (!options.anonymous && key) headers.Authorization = `Bearer ${key}`;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  const response = await fetch(path, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  const text = await response.text();
  const data: unknown = text ? safeJSON(text) : undefined;
  if (!response.ok) {
    if (response.status === 401 && !options.anonymous && options.key === undefined) {
      managementKey.clear();
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    }
    const serverMessage =
      data && typeof data === "object" && "error" in data && typeof data.error === "string" ? data.error : "";
    const message = serverMessage || `${response.status} ${response.statusText}`;
    const retrySameRequest = data && typeof data === "object" && "retry_same_request" in data && typeof data.retry_same_request === "boolean" ? data.retry_same_request : undefined;
    throw new ApiError(response.status, message, retrySameRequest);
  }
  return data as T;
}

function safeJSON(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// ---- Endpoint types ---------------------------------------------------------

export type SetupStatus = {
  setup_required: boolean;
  management_enabled: boolean;
  local_client: boolean;
  remote_allowed: boolean;
};

/** One connected account, as returned by GET /v8/management/credentials. */
export type Credential = {
  id: string;
  auth_index?: string;
  name: string;
  provider: string;
  label?: string;
  account?: string;
  account_type?: string;
  note?: string;
  status?: string;
  status_message?: string;
  disabled: boolean;
  unavailable: boolean;
  runtime_only?: boolean;
  priority?: number;
  next_retry_after?: string;
  last_refresh?: string;
  created_at?: string;
  updated_at?: string;
  weight?: number;
  success?: number;
  failed?: number;
  supports_quota?: boolean;
  /** Cription Router display name, stored in the auth file metadata. */
  nickname?: string;
  /** Curated account identity, saved alongside credentials. */
  appearance?: AccountAppearance;
  /** Only shown blurred, in the account drawer. */
  email?: string;
  /** Codex: claims from the ChatGPT id_token (plan_type is plus, pro, team…). */
  id_token?: { plan_type?: string };
  /** 20 ten-minute buckets (oldest first), roughly the last 3 h 20 m. */
  recent_requests?: Array<{ time: string; success: number; failed: number }>;
  quota_blocked?: boolean;
  last_error?: { code?: string; message?: string; http_status?: number };
  requires_sign_in?: boolean;
  next_action?: string;
  refresh_error?: { code?: string; message?: string; http_status?: number };
};

/** Local requests currently assigned to each account, including open streams. */
export type AccountActivity = {
  by_credential: Record<string, number>;
  /** Optional for compatibility with routers that only report requests in progress. */
  observed_at?: string;
  recent_by_credential?: Record<string, string>;
};

export type CredentialList = { observed_at: string; files: Credential[] };

export type ServerInfo = {
  version: string;
  commit: string;
  build_date: string;
  port: number;
  started_at: string;
  uptime_seconds: number;
};

export const endpoints = {
  setup: "/v8/management/setup",
  serverID: "/v8/management/server/server-id",
  serverInfo: "/v8/management/server/info",
  latestVersion: "/v8/management/server/latest-version",
  credentials: "/v8/management/credentials",
  accountActivity: "/v8/management/observability/requests/in-flight",
  credentialStatus: "/v8/management/credentials/status",
  credentialFields: "/v8/management/credentials/fields",
  credentialModels: "/v8/management/credentials/models",
  modelsRefresh: "/v8/management/credentials/models/refresh",
  oauthStart: "/v8/management/oauth/auth-url",
  oauthStatus: "/v8/management/oauth/status",
  oauthCallback: "/v8/management/oauth/callback",
  oauthSession: "/v8/management/oauth/session",
  routing: "/v8/management/routing",
  routingExplain: "/v8/management/routing/explain",
  quota: "/v8/management/quota",
  quotaRefresh: "/v8/management/quota/refresh",
  usageHistory: "/v8/management/usage/history",
  settings: "/v8/management/settings",
  settingsPassword: "/v8/management/settings/password",
} as const;

export type OAuthStart = {
  status: "ok";
  url: string;
  state: string;
  /** "device" for code-entry flows (xAI, Kimi, Meta, Copilot); absent for browser-redirect flows. */
  flow?: "device";
  user_code?: string;
  expires_in?: number;
  target_auth_id?: string;
};

export type OAuthStatus =
  | { status: "wait" }
  | { status: "error"; error?: string }
  | { status: "ok"; auth_id?: string; verification_error?: string };

/** Enabled accounts of one provider, and how many got a current model list. */
export type ModelsRefresh = { provider: string; accounts: number; refreshed: number };

export type ModelList = { models: Array<{ id: string; display_name?: string; owned_by?: string }> };

export type QuotaWindow = {
  id: string;
  label: string;
  kind: "5h" | "weekly" | "monthly" | "daily" | "other";
  /** 0–100, or null when the provider didn't report usage. */
  used_percent: number | null;
  resets_at: string | null;
  /** 0 when unknown. */
  window_seconds: number;
};

export type ResetCredit = { id: string; remaining: number; expires_at: string | null };
export type ResetCredits = {
  available_count: number;
  credits: ResetCredit[];
  error?: { kind: string; message: string };
};
export type ResetCreditResult = { outcome: "reset" | "already_redeemed" | "nothing_to_reset" | "no_credit"; account: AccountQuota; warning?: string };

export type AccountQuota = {
  auth_id: string;
  name: string;
  provider: string;
  supported: boolean;
  plan?: string;
  windows: QuotaWindow[];
  reset_credits?: ResetCredits;
  observed_at: string | null;
  error?: { kind: "reconnect" | "verify" | "forbidden" | "unsupported" | "no_data" | "failed"; message: string; url?: string };
};

export type QuotaList = { accounts: AccountQuota[] };

/** i includes cache reads and writes; c and w are subsets, not extra tokens. */
export type UsageCounts = { r: number; f: number; i: number; o: number; c: number; w: number; t: number; u: number; p: number };

export type UsageHistory = {
  range: "24h" | "7d" | "30d" | "90d";
  start: number;
  bucket_seconds: number;
  /** Bucket start times, unix seconds. */
  buckets: number[];
  accounts: Array<{ auth_id: string; buckets: UsageCounts[]; total: UsageCounts }>;
  /** False when the router has no key-value store and history won't survive a restart. */
  persisted: boolean;
  /** When the router started preserving complete token accounting, unix seconds. */
  accounting_since?: number;
};

export type RouterSettings = {
  api_keys: string[];
  allow_remote: boolean;
  proxy_url: string;
  claude_catalog: string;
  codex_routing_catalog: string;
  request_retry: number;
  max_retry_credentials: number;
  max_retry_interval: number;
  debug: boolean;
  logging_to_file: boolean;
  logs_max_total_size_mb: number;
  request_log: boolean;
};

export type SettingsResponse = {
  settings: RouterSettings;
  /** MANAGEMENT_PASSWORD is set where the router was started. */
  env_password: boolean;
  /** MANAGEMENT_PASSWORD forces remote management on. */
  remote_forced: boolean;
  /** A password hash is stored in config.yaml (so it can be changed here). */
  password_in_file: boolean;
};
