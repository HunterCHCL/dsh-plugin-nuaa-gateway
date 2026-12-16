/** Local HTTP routes polled by client.js: fallback ask, campus chip, model picker. */
import { pendingAskViews, settleAsk } from './ask.js';
import { campusStatus, launchCampusClient } from './campus.js';
import { readNuaaModelState, saveNuaaModelState } from './models.js';
import { createPriceBook } from './price-book.js';
import { emptyUsageReport } from './usage.js';

function statusFor(result) {
  if (result.ok === true) return 200;
  if (result.error === 'STALE') return 409;
  if (result.error === 'SETTINGS_UNAVAILABLE' || result.error === 'PROVIDER_NOT_FOUND'
    || result.error === 'SETTINGS_READ_FAILED' || result.error === 'SETTINGS_UNSUPPORTED') return 503;
  if (result.error === 'SAVE_FAILED') return 500;
  return 400;
}

/** Register the owner-only exact Fetch routes. */
export function registerRoutes(ctx, config, meter = null, priceBook = null) {
  const book = priceBook !== null && priceBook !== undefined ? priceBook : createPriceBook();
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
        if (request.method === 'GET') return Response.json(readNuaaModelState(connectionCtx));
        let body;
        try { body = await request.json(); } catch (error) { body = undefined; }
        const valid = body !== null && typeof body === 'object' && Array.isArray(body.enabled);
        if (!valid) return Response.json({ ok: false, error: 'INVALID_REQUEST' }, { status: 400 });
        const result = await saveNuaaModelState(connectionCtx, body, body.revision);
        return Response.json(result, { status: statusFor(result) });
      },
    }), 'nuaa-gateway: model selection route');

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
  });
}
