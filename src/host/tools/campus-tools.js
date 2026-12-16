/** Campus status, resolver diagnostics, and EasyConnect tools. */
import { existsSync } from 'node:fs';
import {
  CONNECT_TIMEOUT_MAX_MS, CONNECT_TIMEOUT_MS, CONNECT_POLL_MS,
} from '../constants.js';
import { campusState, diagnosticAdvice, resolvePaths } from '../probes.js';
import { campusHint, easyConnectPath } from '../campus.js';
import { clientRunning, startEasyConnect } from '../process.js';
import { abortableDelay, isAborted } from '../abort.js';

/** Register campus status / diagnostics / EasyConnect tools. */
export function registerCampusTools(ctx, config) {
  ctx.tools.register({
    name: 'nuaa_campus_status',
    description:
      '检查是否处于南航校园网/校 VPN：解析 token.nuaa.edu.cn 并用一次匿名 HTTPS 请求判断 401（可达）还是 483（仅限校内）。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          verdict: { type: 'string' },
          hint: { type: 'string' },
          dnsCampus: { type: 'boolean' },
          addresses: { type: 'array', items: { type: 'string' } },
          // DSH 的 JSON Schema 子集只接受单个 type：可空值用 oneOf 表达。
          httpStatus: { oneOf: [{ type: 'integer' }, { type: 'null' }] },
          error: { type: 'string' },
        },
        required: ['ok', 'verdict'],
      },
      render(args, value) {
        const addresses = (value?.addresses ?? []).join(', ');
        return [{
          type: 'text',
          text: '校园网状态：' + String(value?.verdict ?? 'unknown') +
            '（HTTP ' + String(value?.httpStatus ?? '-') + '；解析=' + (addresses === '' ? '失败' : addresses) + '）' +
            '；' + String(value?.hint ?? ''),
        }];
      },
    },
    async execute(args, exec) {
      const signal = exec?.signal;
      const state = await campusState(signal === undefined ? {} : { signal });
      if (isAborted(signal)) return { ok: false, ...state, hint: '已取消。', error: 'aborted' };
      return { ok: true, ...state, hint: campusHint(state.verdict) };
    },
    isConcurrencySafe() {
      return true;
    },
  });

  ctx.tools.register({
    name: 'nuaa_campus_diag',
    description:
      '诊断「明明连着校园网/VPN，模型调用却报 483」：对比 resolve4、lookup(all)、lookup(family:4) 三条解析路径，' +
      '看它们的 IPv4 地址是否一致，并报告 AAAA 是否存在。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          agree: { type: 'boolean' },
          resolve4: { oneOf: [{ type: 'array', items: { type: 'string' } }, { type: 'null' }] },
          resolve6: { oneOf: [{ type: 'array', items: { type: 'string' } }, { type: 'null' }] },
          lookup: { oneOf: [{ type: 'array', items: { type: 'string' } }, { type: 'null' }] },
          lookupV6: { type: 'array', items: { type: 'string' } },
          lookupFamily4: { oneOf: [{ type: 'array', items: { type: 'string' } }, { type: 'null' }] },
          hasIPv6: { type: 'boolean' },
          advice: { type: 'string' },
          error: { type: 'string' },
        },
        required: ['ok', 'agree'],
      },
      render(args, value) {
        const fmt = (list) => (Array.isArray(list) && list.length > 0 ? list.join(', ') : '-');
        const advice = String(value?.advice ?? '');
        if (value?.agree === true) {
          return [{
            type: 'text',
            text: 'IPv4 解析一致（' + fmt(value.resolve4) + '）' +
              (value.hasIPv6 === true ? '；但系统解析还返回了 IPv6 地址（AAAA）' : '') + '。' +
              (advice === '' ? '483 应另有原因。' : advice),
          }];
        }
        return [{
          type: 'text',
          text: '解析不一致：resolve4=' + fmt(value.resolve4) +
            ' | lookup IPv4=' + fmt((value.lookup ?? []).filter((a) => !String(a).includes(':'))) +
            ' | lookup(family:4)=' + fmt(value.lookupFamily4) +
            '；' + advice,
        }];
      },
    },
    async execute(args, exec) {
      const signal = exec?.signal;
      const paths = await resolvePaths(signal);
      if (isAborted(signal)) return { ok: false, ...paths, error: 'aborted', advice: '已取消诊断。' };
      const advice = diagnosticAdvice(paths);
      return { ok: paths.agree, ...paths, advice };
    },
    isConcurrencySafe() {
      return true;
    },
  });

  ctx.tools.register({
    name: 'nuaa_campus_connect',
    description:
      '在检测到校外访问被拒（483）时启动本机 EasyConnect 客户端。默认启动后立即返回（timeoutMs=0）；' +
      '传 timeoutMs（最大 180000）才会等待隧道就绪。插件不保存账号密码；登录仍由 EasyConnect 自己的窗口完成。',
    parameters: {
      type: 'object',
      properties: {
        timeoutMs: {
          type: 'integer',
          description: '等待隧道就绪的毫秒数；省略时默认 0（启动后立即返回），范围 0–180000。',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          already: { type: 'boolean' },
          alreadyRunning: { type: 'boolean' },
          started: { type: 'boolean' },
          tunnelReady: { type: 'boolean' },
          verdict: { type: 'string' },
          hint: { type: 'string' },
          elapsedMs: { type: 'number' },
          httpStatus: { oneOf: [{ type: 'integer' }, { type: 'null' }] },
          addresses: { type: 'array', items: { type: 'string' } },
          error: { type: 'string' },
        },
        required: ['ok'],
      },
      render(args, value) {
        if (value?.already === true) {
          return [{ type: 'text', text: '校园网已可达，无需启动 EasyConnect（HTTP ' + String(value?.httpStatus ?? '-') + '）。' }];
        }
        if (value?.tunnelReady === true) {
          return [{ type: 'text', text: '已连上校园网（耗时 ' + String(value?.elapsedMs ?? 0) + ' ms）；' + String(value?.hint ?? '') }];
        }
        if (value?.started === true) {
          return [{ type: 'text', text: '客户端已启动，等待登录：' + String(value?.hint ?? '') }];
        }
        if (value?.alreadyRunning === true) {
          return [{ type: 'text', text: '客户端已在运行，等待登录：' + String(value?.hint ?? '') }];
        }
        return [{ type: 'text', text: '未能启动客户端：' + String(value?.error ?? 'unknown') + '；' + String(value?.hint ?? '') }];
      },
    },
    async execute(args, exec) {
      const signal = exec?.signal;
      if (isAborted(signal)) {
        return { ok: false, started: false, tunnelReady: false, error: 'aborted', elapsedMs: 0, hint: '已取消等待。' };
      }
      const requested = Number(args?.timeoutMs);
      const timeoutMs = Number.isFinite(requested)
        ? Math.min(CONNECT_TIMEOUT_MAX_MS, Math.max(0, Math.trunc(requested)))
        : CONNECT_TIMEOUT_MS;
      const before = await campusState(signal === undefined ? {} : { signal });
      if (isAborted(signal)) {
        return {
          ok: false, started: false, tunnelReady: false, ...before,
          elapsedMs: 0, error: 'aborted', hint: '已取消等待。',
        };
      }
      if (before.verdict === 'campus') {
        return {
          ok: true, already: true, tunnelReady: true, ...before,
          elapsedMs: 0, hint: campusHint(before.verdict),
        };
      }
      const exe = easyConnectPath(config);
      if (!existsSync(exe)) {
        return {
          ok: false,
          started: false,
          tunnelReady: false,
          verdict: before.verdict,
          error: 'client-not-found',
          hint: '未找到 EasyConnect：' + exe +
            '；可在插件配置 easyConnectPath 里指定实际路径，或手动启动客户端',
        };
      }
      // Reuse an already-open client instead of spawning a second copy: the
      // running instance owns the login window and the tunnel.
      const alreadyRunning = await clientRunning();
      if (isAborted(signal)) {
        return { ok: false, started: false, alreadyRunning, tunnelReady: false, ...before, elapsedMs: 0, error: 'aborted', hint: '已取消等待。' };
      }
      let started = false;
      if (!alreadyRunning) {
        const launched = await startEasyConnect(exe);
        if (!launched.ok) {
          return {
            ok: false,
            started: false,
            tunnelReady: false,
            verdict: before.verdict,
            error: launched.error,
            hint: '启动 EasyConnect 失败，请手动打开客户端',
          };
        }
        started = true;
      }
      if (isAborted(signal)) {
        return { ok: false, started, alreadyRunning, tunnelReady: false, ...before, elapsedMs: 0, error: 'aborted', hint: '已取消等待。' };
      }

      const startedAt = Date.now();
      let current = before;
      if (timeoutMs > 0) {
        while (Date.now() - startedAt < timeoutMs) {
          await abortableDelay(CONNECT_POLL_MS, signal);
          if (isAborted(signal)) {
            return {
              ok: false, started, alreadyRunning, tunnelReady: false, ...current,
              elapsedMs: Date.now() - startedAt, error: 'aborted', hint: '已取消等待。',
            };
          }
          current = await campusState(signal === undefined ? {} : { signal });
          if (isAborted(signal)) {
            return { ok: false, started, alreadyRunning, tunnelReady: false, ...current, elapsedMs: Date.now() - startedAt, error: 'aborted', hint: '已取消等待。' };
          }
          if (current.verdict === 'campus') {
            return {
              ok: true,
              started,
              alreadyRunning,
              tunnelReady: true,
              ...current,
              elapsedMs: Date.now() - startedAt,
              hint: campusHint(current.verdict) + '；需要切换模型时说「切到 NUAA」',
            };
          }
        }
      } else {
        current = await campusState(signal === undefined ? {} : { signal });
        if (isAborted(signal)) {
          return { ok: false, started, alreadyRunning, tunnelReady: false, ...current, elapsedMs: Date.now() - startedAt, error: 'aborted', hint: '已取消等待。' };
        }
        if (current.verdict === 'campus') {
          return {
            ok: true,
            started,
            alreadyRunning,
            tunnelReady: true,
            ...current,
            elapsedMs: Date.now() - startedAt,
            hint: campusHint(current.verdict) + '；需要切换模型时说「切到 NUAA」',
          };
        }
      }

      if (isAborted(signal)) {
        return { ok: false, started, alreadyRunning, tunnelReady: false, ...current, elapsedMs: Date.now() - startedAt, error: 'aborted', hint: '已取消等待。' };
      }

      // Started but not authenticated yet. This is NOT a fatal failure: report
      // the launched flag and what the human still has to do.
      return {
        ok: false,
        started,
        alreadyRunning,
        tunnelReady: false,
        ...current,
        elapsedMs: Date.now() - startedAt,
        error: 'awaiting-login',
        hint: (timeoutMs > 0
          ? '客户端已启动，但 ' + Math.round(timeoutMs / 1000) + ' 秒内隧道仍未就绪。'
          : '客户端已启动。') +
          '请在 EasyConnect 窗口用统一身份认证登录；登录完成后调用 nuaa_campus_status 确认即可访问校内模型。',
      };
    },
    isConcurrencySafe() {
      return false;
    },
  });
}
