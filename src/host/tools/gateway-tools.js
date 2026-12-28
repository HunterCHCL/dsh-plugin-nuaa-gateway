/** gateway_health + gateway_route tool definitions. */
import {
  FALLBACK_MODEL, FALLBACK_PROVIDER, PRIMARY_MODEL, PRIMARY_PROVIDER,
} from '../constants.js';
import { probeGateway, routingFacts } from '../health.js';

/** Register the NUAA health probe and routing tools. */
export function registerGatewayTools(ctx) {
  ctx.tools.register({
    name: 'nuaa_gateway_health',
    description:
      '探测 NUAA 网关（token.nuaa.edu.cn）上的 deepseek-flash（最新1214版）是否可用，返回可用性、耗时与失败原因。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          model: { type: 'string' },
          ms: { type: 'number' },
          finish: { type: 'string' },
          text: { type: 'string' },
          error: { type: 'string' },
          providers: { type: 'array', items: { type: 'string' } },
          defaultProvider: { type: 'string' },
          defaultModel: { type: 'string' },
          lastFallback: { type: 'string' },
          sticky: { type: 'string' },
        },
        required: ['ok'],
      },
      render(args, value) {
        const routing = '注册路由=[' + (value?.providers ?? []).join(',') + ']，默认=' +
          String(value?.defaultProvider ?? '') + '/' + String(value?.defaultModel ?? '') +
          '，最近回退=' + (value?.lastFallback === '' || value?.lastFallback === undefined
            ? '无' : String(value.lastFallback)) +
          '，静默会话=' + (value?.sticky === undefined || value?.sticky === '' ? '无' : String(value.sticky));
        const finish = String(value?.finish ?? '') +
          (value?.finish === 'max-tokens' ? '（探测预算用尽，属正常）' : '');
        return [{
          type: 'text',
          text: value?.ok === true
            ? 'NUAA 网关正常：' + String(value.model) + '，' + String(value.ms) + 'ms，finish=' +
              finish + '；' + routing
            : 'NUAA 网关不可用：' + String(value?.error ?? value?.finish ?? 'unknown') + '；' + routing,
        }];
      },
    },
    async execute(args, exec) {
      return await probeGateway(ctx, exec?.signal);
    },
    isConcurrencySafe() {
      return true;
    },
  });

  ctx.tools.register({
    name: 'nuaa_gateway_route',
    description:
      '管理模型路由：status 查看当前默认，prefer 把当前会话与默认模型切到 NUAA 网关，restore 切回 DeepSeek 官方。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['status', 'prefer', 'restore'] },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          scope: { type: 'string' },
          provider: { type: 'string' },
          model: { type: 'string' },
          defaultProvider: { type: 'string' },
          defaultModel: { type: 'string' },
          providers: { type: 'array', items: { type: 'string' } },
          lastFallback: { type: 'string' },
          sticky: { type: 'string' },
          error: { type: 'string' },
        },
        required: ['ok'],
      },
      render(args, value) {
        const action = String(args?.action ?? 'status');
        if (value?.ok !== true) return [{ type: 'text', text: '路由切换失败：' + String(value?.error ?? 'unknown') }];
        const facts = '默认=' + String(value.defaultProvider ?? '') + '/' + String(value.defaultModel ?? '');
        if (action === 'status') return [{ type: 'text', text: '当前请求路由：' + facts }];
        const note = value?.error ? '（' + String(value.error) + '）' : '';
        return [{
          type: 'text',
          text: (action === 'prefer' ? '已切到 NUAA 网关：' : '已切回 DeepSeek 官方：') +
            String(value.provider ?? '') + '/' + String(value.model ?? '') + '；' + facts + note,
        }];
      },
    },
    async execute(args, exec) {
      const action = String(args?.action ?? 'status');
      if (action === 'status') {
        return { ok: true, scope: 'status', ...routingFacts(ctx) };
      }
      if (action !== 'prefer' && action !== 'restore') {
        return { ok: false, scope: 'status', error: 'invalid action: ' + action };
      }
      const selection = action === 'prefer'
        ? { provider: PRIMARY_PROVIDER, model: PRIMARY_MODEL }
        : { provider: FALLBACK_PROVIDER, model: FALLBACK_MODEL };
      const sessionId = exec?.agent?.id;
      const controller = ctx.get('sessionController');
      if (sessionId !== undefined && controller !== undefined &&
        typeof controller.selectModel === 'function') {
        try {
          const result = await controller.selectModel({ sessionId, ...selection });
          const selected = result?.selected ?? selection;
          let defaultError = '';
          const defaultModel = ctx.get('agentDefaultModel');
          if (typeof defaultModel?.saveSelection === 'function') {
            try {
              await defaultModel.saveSelection(selection);
            } catch (error) {
              defaultError = error instanceof Error ? error.message : String(error);
            }
          }
          const facts = routingFacts(ctx);
          const defaultMatches = facts.defaultProvider === String(selected.provider ?? selection.provider) &&
            facts.defaultModel === String(selected.model ?? selection.model);
          return {
            ok: true,
            scope: defaultMatches ? 'session+default' : 'session',
            provider: String(selected.provider ?? selection.provider),
            model: String(selected.model ?? selection.model),
            defaultProvider: facts.defaultProvider,
            defaultModel: facts.defaultModel,
            ...(defaultError === '' ? {} : { error: 'default-save-failed: ' + defaultError }),
          };
        } catch (error) {
          return {
            ok: false,
            scope: 'session',
            provider: selection.provider,
            model: selection.model,
            error: error instanceof Error ? error.message : String(error),
          };
        }
      }
      const defaultModel = ctx.get('agentDefaultModel');
      if (typeof defaultModel?.saveSelection !== 'function') {
        return {
          ok: false,
          scope: 'default',
          provider: selection.provider,
          model: selection.model,
          error: 'agentDefaultModel service is unavailable',
        };
      }
      try {
        await defaultModel.saveSelection(selection);
        const facts = routingFacts(ctx);
        return {
          ok: true,
          scope: 'default',
          provider: selection.provider,
          model: selection.model,
          defaultProvider: facts.defaultProvider,
          defaultModel: facts.defaultModel,
        };
      } catch (error) {
        return { ok: false, scope: 'default', error: error instanceof Error ? error.message : String(error) };
      }
    },
    isConcurrencySafe() {
      return false;
    },
  });
}
