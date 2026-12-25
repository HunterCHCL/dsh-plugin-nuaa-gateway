/** Shared constants for the NUAA gateway Host plugin. */

/** Gateway host whose resolution and HTTP answer reveal campus reachability. */
export const CAMPUS_HOST = 'token.nuaa.edu.cn';
/** Gateway API base; /me under it reports the account's quota. */
export const DEFAULT_BASE_URL = 'https://token.nuaa.edu.cn/v1';
/** Environment variable that carries the gateway key when no explicit key is configured. */
export const DEFAULT_KEY_ENV = 'NUAA_GATEWAY_KEY';
/** Default EasyConnect client path on Windows. */
export const DEFAULT_EASYCONNECT = 'C:\\Program Files (x86)\\Sangfor\\SSL\\EasyConnect\\EasyConnect.exe';
/** Default wait after launching the client: 0 = start and return immediately. */
export const CONNECT_TIMEOUT_MS = 0;
/** Largest accepted timeoutMs for nuaa_campus_connect. */
export const CONNECT_TIMEOUT_MAX_MS = 180000;
/** Poll cadence while waiting for the tunnel. */
export const CONNECT_POLL_MS = 3000;
/** Attempts for one campus probe; transient DNS/TLS failures get a retry. */
export const PROBE_ATTEMPTS = 2;
/** Backoff between probe attempts. */
export const PROBE_RETRY_DELAY_MS = 500;
/** Per-attempt HTTPS probe timeout; a black-holed path must fail in one attempt. */
export const PROBE_TIMEOUT_MS = 3000;
/** Upper bound for one DNS query in the campus and diagnostic paths. */
export const DNS_QUERY_TIMEOUT_MS = 3000;

/** Gateway route declared in this bundle's patch. */
export const PRIMARY_PROVIDER = 'nuaa';
/** Newest 1214 Flash; the old deepseek-v4.1-flash stays available in the catalog. */
export const PRIMARY_MODEL = 'deepseek-flash';
/** Built-in route used when the gateway fails. */
export const FALLBACK_PROVIDER = 'deepseek-official';
export const FALLBACK_MODEL = 'deepseek-flash';
/** Marker the health probe sets to bypass the fallback wrapper. */
export const PROBE = '__nuaaProbe';
/** Marker this plugin's own primary retry sets, so the wrapper does not recurse. */
export const RETRY = '__nuaaRetry';
/** Marker for a request already clamped by this plugin (prevents recursive re-entry). */
export const CLAMPED = '__nuaaClamped';
/** Primary attempt budget: the initial call plus two retries. */
export const PRIMARY_ATTEMPTS = 3;
/** Backoff after each failed primary attempt; the last value repeats. */
export const PRIMARY_RETRY_DELAYS_MS = [400, 1200];
/** Backoff for a 483 that arrives while the campus probe says we ARE on campus. */
export const SPURIOUS_BLOCK_DELAYS_MS = [1500, 3000, 6000];
/** Fallback attempt budget: the initial call plus one retry. */
export const FALLBACK_ATTEMPTS = 2;
/** Backoff between fallback attempts. */
export const FALLBACK_RETRY_DELAY_MS = 600;
/** Failure codes worth another attempt on the same route. */
export const RETRYABLE_CODES = new Set([
  'TRANSPORT', 'SERVER', 'RATE_LIMIT', 'EMPTY_RESPONSE', 'TIMEOUT', 'NETWORK', 'UNKNOWN',
]);
/** Failures DSH itself recovers from; pass the original failure through untouched. */
export const SELF_HEALING_CODES = new Set(['IMAGE_OFFLOAD_REQUIRED', 'CONTEXT_WINDOW_EXCEEDED']);
/** How long "use official, do not ask again" keeps suppressing the dialog. */
export const STICKY_MS = 30 * 60 * 1000;
/** How long an unclaimed ask waits for a connected page before falling back by itself. */
export const ASK_UNCLAIMED_MS = 3000;
/** How long a claimed ask waits for the user's answer. */
export const ASK_ANSWER_MS = 60000;
/** How long one campus probe is reused. */
export const CAMPUS_CACHE_MS = 15000;
/** How long one quota result is reused. */
export const QUOTA_CACHE_MS = 60000;
/** Combined input + max_completion_tokens limit observed for deepseek-v4.1-flash (see CHANGELOG 2.7.3). */
export const GATEWAY_TOTAL_LIMIT = 272144;
/** Context cap for NUAA_LARGE_CONTEXT_MODEL_IDS (their advertised ~1.02M window). */
export const GATEWAY_LARGE_CONTEXT_LIMIT = 1024000;
/** Output cap for each NUAA model; leaves room for input under the combined limit. */
export const GATEWAY_OUTPUT_TOKEN_CAP = 131072;
/**
 * Hard upper bound the gateway accepts for max_completion_tokens on the
 * tool-enabled / fallback routes observed on 2026-12-25: requests above
 * 393216 are rejected with `Range of max_completion_tokens should be [1, 393216]`.
 * The gateway catalog's nominal max_tokens can be larger, so settings and the
 * runtime guard never allow a larger output cap.
 */
export const GATEWAY_MAX_COMPLETION_TOKENS = 393216;
/** Upper bound for a /me response body we are willing to buffer. */
export const MAX_ACCOUNT_BODY_BYTES = 1024 * 1024;
/** Timeout for the explicit gateway model catalog fetch. */
export const GATEWAY_CATALOG_TIMEOUT_MS = 10000;
/** Upper bound for a /models response body we are willing to buffer. */
export const MAX_GATEWAY_CATALOG_BODY_BYTES = 4 * 1024 * 1024;
