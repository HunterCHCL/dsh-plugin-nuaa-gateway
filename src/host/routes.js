/** Local HTTP routes polled by client.js: fallback ask, campus chip, model picker. */
import { pendingAskViews, settleAsk } from './ask.js';
import { campusStatus, launchCampusClient } from './campus.js';
import { createGatewayCatalog } from './gateway-catalog.js';
import { redactSecrets } from './gateway-http.js';
import { createModelLockBook } from './model-locks.js';
import { readNuaaModelState, saveNuaaModelState } from './models.js';
import { createPriceBook } from './price-book.js';
import { createPriceScheduleBook } from './price-schedules.js';
import { emptyUsageReport } from './usage.js';

function statusFor(result) {
  if (result.ok === true) return 200;
  if (result.error === 'STALE') return 409;
  if (result.error === 'SETTINGS_UNAVAILABLE' || result.error === 'PROVIDER_NOT_FOUND'
    || result.error === 'SETTINGS_READ_FAILED' || result.error === 'SETTINGS_UNSUPPORTED') return 503;
  if (result.error === 'SAVE_FAILED') return 500;
  return 400;
}

function statusForFetch(result) {
  if (result.ok === true) return 200;
  if (result.error === 'NO_KEY' || result.error === 'BAD_BASE_URL') return 400;
  if (result.error === 'SETTINGS_UNAVAILABLE' || result.error === 'PROVIDER_NOT_FOUND'
    || result.error === 'SETTINGS_READ_FAILED' || result.error === 'SETTINGS_UNSUPPORTED') return 503;
  return 502;
}

/** Register the owner-only exact Fetch routes. */
export function registerRoutes(ctx, config, meter = null, priceBook = null, gatewayCatalog = null, lockBook = null, scheduleBook = null) {
  const book = priceBook !== null && priceBook !== undefined ? priceBook : createPriceBook();
  const catalog = gatewayCatalog !== null && gatewayCatalog !== undefined ? gatewayCatalog : createGatewayCatalog();
  const locks = lockBook !== null && lockBook !== undefined ? lockBook : createModelLockBook();
  const schedules = scheduleBook !== null && scheduleBook !== undefined ? scheduleBook : createPriceScheduleBook();
  ctx.inject(['connection'], (connectionCtx) => {
    const connection = connectionCtx.connection;
    if (connection === null || connection === undefined) return;
    if (connection.fetch === undefined || typeof connection.fetch.register !== 'function') return;
    if (typeof connectionCtx.effect !== 'function') return;

    connectionCtx.effect(() => connection.fetch.register({
      path: '/api/nuaa-gateway/ask',
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        if (request.method === 'GET') {
          const asks = pendingAskViews();
          return Response.json({ asks, ask: asks.length > 0 ? asks[0] : null });
        }
        let body;
        try { body = await request.json(); } catch (error) { body = undefined; }
        const id = body !== null && typeof body === 'object' && typeof body.id === 'string' ? body.id : '';
        const requested = body !== null && typeof body === 'object' && typeof body.action === 'string'
          ? body.action
          : 'fallback';
        const action = requested === 'cancel' || requested === 'fallback-sticky' ? requested : 'fallback';
        if (!settleAsk(id, action)) {
          return Response.json({ ok: false, error: 'stale' }, { status: 409 });
        }
        return Response.json({ ok: true, action });
      },
    }), 'nuaa-gateway: fallback ask route');

    connectionCtx.effect(() => connection.fetch.register({
      path: '/api/nuaa-gateway/campus',
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        if (request.method === 'GET') return Response.json(await campusStatus(connectionCtx, config));
        let body;
        try { body = await request.json(); } catch (error) { body = undefined; }
        const action = body !== null && typeof body === 'object' && body.action === 'connect'
          ? 'connect'
          : 'status';
        if (action === 'status') return Response.json(await campusStatus(connectionCtx, config));
        return Response.json(await launchCampusClient(connectionCtx, config));
      },
    }), 'nuaa-gateway: campus status route');

    connectionCtx.effect(() => connection.fetch.register({
      path: '/api/nuaa-gateway/models',
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        if (request.method === 'GET') {
          const state = readNuaaModelState(connectionCtx, catalog);
          if (state !== null && typeof state === 'object' && state.ok === true) {
            return Response.json({ ...state, locks: locks.snapshot() });
          }
          return Response.json(state);
        }
        let body;
        try { body = await request.json(); } catch (error) { body = undefined; }
        const valid = body !== null && typeof body === 'object' && Array.isArray(body.enabled);
        if (!valid) return Response.json({ ok: false, error: 'INVALID_REQUEST' }, { status: 400 });
        const result = await saveNuaaModelState(connectionCtx, body, body.revision, catalog);
        const payload = result !== null && typeof result === 'object'
          && (result.ok === true || Array.isArray(result.models))
          ? { ...result, locks: locks.snapshot() } : result;
        return Response.json(payload, { status: statusFor(result) });
      },
    }), 'nuaa-gateway: model selection route');

    connectionCtx.effect(() => connection.fetch.register({
      path: '/api/nuaa-gateway/models/fetch',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async () => {
        let refreshed;
        try {
          refreshed = await catalog.refresh(connectionCtx, config);
        } catch (error) {
          refreshed = {
            ok: false,
            error: 'FETCH_FAILED',
            message: redactSecrets(error instanceof Error ? error.message : String(error)),
          };
        }
        if (refreshed === null || typeof refreshed !== 'object' || refreshed.ok !== true) {
          return Response.json(refreshed, { status: statusForFetch(refreshed) });
        }
        if (typeof locks.replaceNames === 'function' && typeof catalog.names === 'function') {
          locks.replaceNames(catalog.names());
        }
        const state = readNuaaModelState(connectionCtx, catalog);
        if (state === null || typeof state !== 'object' || state.ok !== true) {
          return Response.json(state, { status: statusFor(state) });
        }
        return Response.json({
          ...state,
          fetchedAt: refreshed.fetchedAt,
          summary: refreshed.summary,
          locks: locks.snapshot(),
        });
      },
    }), 'nuaa-gateway: gateway model catalog fetch route');

    connectionCtx.effect(() => connection.fetch.register({
      path: '/api/nuaa-gateway/models/locks',
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        if (request.method === 'GET') return Response.json(locks.snapshot());
        let body;
        try { body = await request.json(); } catch (error) { body = undefined; }
        if (body === null || typeof body !== 'object' || !Array.isArray(body.ids)) {
          return Response.json({ ok: false, error: 'INVALID_LOCKS', message: '设置锁必须是模型 ID 数组。' },
            { status: 400 });
        }
        const result = locks.replace(body.ids);
        return Response.json(result, { status: result.ok === true ? 200 : 400 });
      },
    }), 'nuaa-gateway: model settings lock route');

    connectionCtx.effect(() => connection.fetch.register({
      path: '/api/nuaa-gateway/usage',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request) => {
        if (meter !== null && meter !== undefined) {
          if (typeof meter.report === 'function') return Response.json(meter.report());
        }
        return Response.json(emptyUsageReport());
      },
    }), 'nuaa-gateway: local usage pricing route');

    connectionCtx.effect(() => connection.fetch.register({
      path: '/api/nuaa-gateway/prices',
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        if (request.method === 'GET') return Response.json(book.snapshot());
        let body;
        try { body = await request.json(); } catch (error) { body = undefined; }
        if (body === null || typeof body !== 'object' || !Array.isArray(body.entries)) {
          return Response.json({ ok: false, error: 'INVALID_ENTRIES', message: '价格表必须是条目数组。' },
            { status: 400 });
        }
        const result = book.replace(body.entries);
        return Response.json(result, { status: result.ok === true ? 200 : 400 });
      },
    }), 'nuaa-gateway: local price book route');

    connectionCtx.effect(() => connection.fetch.register({
      path: '/api/nuaa-gateway/schedules',
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        if (request.method === 'GET') return Response.json(schedules.snapshot());
        let body;
        try { body = await request.json(); } catch (error) { body = undefined; }
        if (body === null || typeof body !== 'object' || Array.isArray(body)
          || typeof body.model !== 'string'
          || !Object.prototype.hasOwnProperty.call(body, 'schedule')) {
          return Response.json({
            ok: false, error: 'INVALID_SCHEDULE',
            message: '请求必须包含模型 ID 与时段规则（规则可为 null 表示恢复默认）。',
          }, { status: 400 });
        }
        const result = schedules.set(body.model, body.schedule);
        if (result === null || typeof result !== 'object' || result.ok !== true) {
          return Response.json(result, { status: 400 });
        }
        return Response.json({ ...result.snapshot, model: result.model, item: result.item });
      },
    }), 'nuaa-gateway: local pricing schedule route');
  });
}
