/** Host plugin entry: wire the llm/stream guard, routes, and tools. */
import { PRIMARY_PROVIDER } from './constants.js';
import { withFallback } from './fallback.js';
import { createGatewayCatalog } from './gateway-catalog.js';
import {
  createFileModelLockStore, createModelLockBook, defaultModelLockStorePath,
} from './model-locks.js';
import { registerRoutes } from './routes.js';
import { registerTools } from './tools/index.js';
import { createPriceBook, createFilePriceStore } from './price-book.js';
import {
  createFilePriceScheduleStore, createPriceScheduleBook, defaultPriceScheduleStorePath,
} from './price-schedules.js';
import { fetchGatewayAccount } from './quota.js';
import { createFileUsageStore, createUsageMeter, monitorUsageStream } from './usage.js';

/** Host services this plugin registers into. */
export const inject = ['llm', 'tools'];

/** Apply the NUAA gateway plugin to a DSH host context. */
export function apply(ctx, config) {
  const rowConfig = config !== null && config !== undefined && typeof config === 'object' ? config : {};
  const storePath = typeof rowConfig.usageStorePath === 'string' ? rowConfig.usageStorePath.trim() : '';
  const priceStorePath = typeof rowConfig.priceStorePath === 'string' ? rowConfig.priceStorePath.trim() : '';
  const configuredLockPath = rowConfig.modelLockStorePath;
  const modelLockStorePath = configuredLockPath === false
    ? ''
    : typeof configuredLockPath === 'string' && configuredLockPath.trim() !== ''
        ? configuredLockPath.trim()
      : defaultModelLockStorePath();
  const configuredSchedulePath = rowConfig.priceScheduleStorePath;
  const priceScheduleStorePath = configuredSchedulePath === false
    ? ''
    : typeof configuredSchedulePath === 'string' && configuredSchedulePath.trim() !== ''
      ? configuredSchedulePath.trim()
      : defaultPriceScheduleStorePath();
  const scheduleBook = createPriceScheduleBook({
    store: priceScheduleStorePath === '' ? null : createFilePriceScheduleStore(priceScheduleStorePath),
  });
  const meter = createUsageMeter({
    readQuota: async () => {
      try {
        return await fetchGatewayAccount(ctx, rowConfig);
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.code ?? error.message : String(error) };
      }
    },
    store: storePath === '' ? null : createFileUsageStore(storePath),
    scheduleFor: (modelId) => scheduleBook.effectiveFor(modelId),
  });
  const priceBook = createPriceBook({
    store: priceStorePath === '' ? null : createFilePriceStore(priceStorePath),
  });
  const lockBook = createModelLockBook({
    store: modelLockStorePath === '' ? null : createFileModelLockStore(modelLockStorePath),
  });
  const gatewayCatalog = createGatewayCatalog({ names: lockBook.nameMap() });
  meter.noteRequestStart();
  if (typeof ctx.effect === 'function') ctx.effect(() => () => meter.dispose());
  ctx.on('llm/stream', (options, next) => {
    if (options === null || typeof options !== 'object' || options.provider !== PRIMARY_PROVIDER ||
      options.__nuaaProbe === true) {
      return next();
    }
    if (options.__nuaaRetry === true) {
      return monitorUsageStream(meter, options, next());
    }
    return withFallback(ctx, options, () => monitorUsageStream(meter, options, next()));
  });
  registerRoutes(ctx, rowConfig, meter, priceBook, gatewayCatalog, lockBook, scheduleBook);
  registerTools(ctx, rowConfig);
}
