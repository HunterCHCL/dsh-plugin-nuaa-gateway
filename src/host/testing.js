/** Pure/semi-pure exports for offline tests; not part of the public plugin API. */
import * as constants from './constants.js';
import {
  campusHint, campusStatus, easyConnectPath, launchCampusClient,
} from './campus.js';
import {
  campusState, confirmOffCampus, diagnosticAdvice, probeEndpoint, resolveCampus, resolvePaths,
} from './probes.js';
import {
  failureDetail, explainFailure, isCampusBlock, isRetryable, isSelfHealingFailure, shortMessage,
} from './failures.js';
import {
  declaredToolCallIds, fallbackOptionsFor, isHistoryRejection, keepsToolResult,
  switchNotice, textOnlyMessages,
} from './projection.js';
import { attemptOnce, withFallback } from './fallback.js';
import {
  fetchGatewayAccount, formatResetClock, gatewayAccountUrl, gatewayBase, gatewayKey, groupDigits,
  quotaStatus, quotaView, resolveGatewayKey,
} from './quota.js';
import { pendingAskViews, pendingAskTimerState, requestFallbackDecision, settleAsk } from './ask.js';
import { clientRunning, startEasyConnect } from './process.js';
import { probeGateway, routingFacts } from './health.js';
import { resetState, state, stickySnapshot } from './state.js';
import { abortableDelay, isAborted, raceTimeout } from './abort.js';
import {
  NUAA_DEFAULT_REASONING, NUAA_LARGE_CONTEXT_MODEL_IDS, NUAA_MODEL_IDS, NUAA_MODEL_LIMITS, NUAA_MODELS,
  NUAA_REASONING_EFFORTS, nuaaModelConfig, publicNuaaModels, readNuaaModelState, saveNuaaModelSelection,
  saveNuaaModelState,
} from './models.js';
import {
  NUAA_PRICING_CAPTURED_AT, NUAA_PRICING_CURRENCY, NUAA_PRICING_UNIT_TOKENS,
  estimateNuaaCost, nuaaPricingFor, publicNuaaPricing,
} from './pricing.js';
import {
  inferPriceBuckets, periodForModel, solveComponentPrices, zonedTimeParts,
  PRICE_COMPONENTS, PRICE_COMPONENT_LABELS, PRICE_FIT_TOLERANCE_CNY, USAGE_TIME_ZONE,
} from './price-inference.js';
import {
  PRICE_BOOK_MAX_ENTRIES, PRICE_BOOK_PRICE_FIELDS, PRICE_BOOK_VERSION,
  createFilePriceStore, createPriceBook,
} from './price-book.js';
import {
  USAGE_BASELINE_FRESH_MS, USAGE_MAX_OBSERVATIONS, USAGE_QUOTA_DELAY_MS, USAGE_QUOTA_RETRIES,
  USAGE_QUOTA_RETRY_MS, USAGE_REPORT_CHART_POINTS, USAGE_REPORT_MAX_BUCKETS, USAGE_RETENTION_MS,
  USAGE_STORE_VERSION, createFileUsageStore, createUsageMeter, emptyUsageReport,
  monitorUsageStream, normalizeUsage, usageTokenTotal,
} from './usage.js';

export const __testing = {
  ...constants,
  state,
  resetState,
  stickySnapshot,
  campusHint,
  campusStatus,
  easyConnectPath,
  launchCampusClient,
  campusState,
  confirmOffCampus,
  diagnosticAdvice,
  probeEndpoint,
  resolveCampus,
  resolvePaths,
  failureDetail,
  explainFailure,
  isCampusBlock,
  isRetryable,
  isSelfHealingFailure,
  shortMessage,
  declaredToolCallIds,
  fallbackOptionsFor,
  isHistoryRejection,
  keepsToolResult,
  switchNotice,
  textOnlyMessages,
  attemptOnce,
  withFallback,
  fetchGatewayAccount,
  formatResetClock,
  gatewayAccountUrl,
  gatewayBase,
  gatewayKey,
  groupDigits,
  quotaStatus,
  quotaView,
  resolveGatewayKey,
  pendingAskViews,
  pendingAskTimerState,
  requestFallbackDecision,
  settleAsk,
  clientRunning,
  startEasyConnect,
  probeGateway,
  routingFacts,
  abortableDelay,
  isAborted,
  raceTimeout,
  NUAA_DEFAULT_REASONING,
  NUAA_LARGE_CONTEXT_MODEL_IDS,
  NUAA_MODEL_LIMITS,
  NUAA_MODEL_IDS,
  NUAA_MODELS,
  NUAA_REASONING_EFFORTS,
  NUAA_PRICING_CAPTURED_AT,
  NUAA_PRICING_CURRENCY,
  NUAA_PRICING_UNIT_TOKENS,
  estimateNuaaCost,
  nuaaModelConfig,
  nuaaPricingFor,
  publicNuaaModels,
  publicNuaaPricing,
  readNuaaModelState,
  saveNuaaModelSelection,
  saveNuaaModelState,
  PRICE_COMPONENTS,
  PRICE_COMPONENT_LABELS,
  PRICE_FIT_TOLERANCE_CNY,
  PRICE_BOOK_MAX_ENTRIES,
  PRICE_BOOK_PRICE_FIELDS,
  PRICE_BOOK_VERSION,
  createFilePriceStore,
  createPriceBook,
  USAGE_TIME_ZONE,
  inferPriceBuckets,
  periodForModel,
  solveComponentPrices,
  zonedTimeParts,
  USAGE_BASELINE_FRESH_MS,
  USAGE_MAX_OBSERVATIONS,
  USAGE_QUOTA_DELAY_MS,
  USAGE_QUOTA_RETRIES,
  USAGE_QUOTA_RETRY_MS,
  USAGE_REPORT_CHART_POINTS,
  USAGE_REPORT_MAX_BUCKETS,
  USAGE_RETENTION_MS,
  USAGE_STORE_VERSION,
  createFileUsageStore,
  createUsageMeter,
  emptyUsageReport,
  monitorUsageStream,
  normalizeUsage,
  usageTokenTotal,
};
