// Bundle patch checks (parsed with a local YAML-subset parser; no js-yaml skip).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as plugin from '../../index.js';
import { parseSimpleYaml } from '../support/yaml.mjs';

const t = plugin.__testing;

export async function run({ check, equal, assert, deepEqual, root }) {
  const file = join(root, 'cordis.patch.yml');
  const text = readFileSync(file, 'utf8');
  const doc = parseSimpleYaml(text);

  await check('source cordis.patch.yml 可解析且无明文令牌', () => {
    assert(!/sk-[A-Za-z0-9]{20,}/.test(text), '补丁里仍有明文令牌');
    equal(doc.length, 3, 'entry 数量');
    equal(doc[0].id, 'llm-pi-ai');
    const nuaa = doc[0].config.providers.nuaa;
    equal(nuaa.baseURL, 'https://token.nuaa.edu.cn/v1');
    equal(nuaa.apiKeyEnv, 'NUAA_GATEWAY_KEY');
    equal(nuaa.models[0].id, 'deepseek-v4.1-flash');
    equal(doc[1].config.provider, 'nuaa');
    equal(doc[1].config.model, 'deepseek-flash');
    equal(t.PRIMARY_MODEL, 'deepseek-flash');
    equal(t.FALLBACK_MODEL, 'deepseek-flash');
    equal(doc[2].insert[0].id, 'nuaa-gateway');
    equal(doc[2].insert[0].config.apiKeyEnv, 'NUAA_GATEWAY_KEY');
  });

  await check('contextWindow 等于网关合计上限 272144，maxTokens 留足余量', () => {
    const model = doc[0].config.providers.nuaa.models[0];
    equal(model.contextWindow, t.GATEWAY_TOTAL_LIMIT, 'contextWindow');
    equal(model.maxTokens, 131072, 'maxTokens');
    assert(model.contextWindow > model.maxTokens,
      'contextWindow 必须大于 maxTokens');
    assert(model.contextWindow === 272144, '不能用网关目录的 1,000,000 覆盖有效总容量');
    assert(model.maxTokens < model.contextWindow - 100000,
      '应至少为输入留下约 10 万 token 的窗口');
  });

  await check('指定的 4 个 1.02M 模型使用 1024000 上下文，maxTokens 仍封顶 131072', () => {
    const byId = new Map(doc[0].config.providers.nuaa.models.map(model => [model.id, model]));
    for (const id of t.NUAA_LARGE_CONTEXT_MODEL_IDS) {
      const model = byId.get(id);
      assert(model !== undefined, id + ' 缺失');
      equal(model.contextWindow, 1024000, id + ' contextWindow');
      equal(model.maxTokens, 131072, id + ' maxTokens');
    }
    equal(byId.get('deepseek-v4.1-flash').contextWindow, 272144, '默认模型不能被放宽');
  });

  await check('模型声明图片输入并带上网关要求的 max_completion_tokens', () => {
    const model = doc[0].config.providers.nuaa.models[0];
    assert(Array.isArray(model.input), 'input 必须是数组');
    assert(model.input.includes('text'), 'input 缺 text');
    assert(model.input.includes('image'), 'input 缺 image');
    equal(doc[0].config.providers.nuaa.compat.thinkingFormat, 'deepseek');
    equal(doc[0].config.providers.nuaa.compat.maxTokensField, 'max_completion_tokens');
  });

  await check('aliyun provider 与可选 easyConnectPath 注释仍在（bundle 侧效应可追踪）', () => {
    const providers = doc[0].config.providers;
    assert(providers.aliyun && Array.isArray(providers.aliyun.models), '缺少 aliyun provider');
    equal(providers.aliyun.models.length, 14, 'aliyun 模型数');
    assert(text.includes('# easyConnectPath:'), '没有 easyConnectPath 配置注释提示');
  });

  await check('NUAA 19 个模型与 Host 目录一致，并全部声明 7 个推理等级', () => {
    const nuaa = doc[0].config.providers.nuaa;
    equal(nuaa.models.length, 19, 'NUAA 模型数');
    equal(new Set(nuaa.models.map(model => model.id)).size, 19, '模型 id 应唯一');
    equal(nuaa.reasoning, 'high', 'provider 默认推理等级');
    deepEqual(nuaa.models, t.NUAA_MODELS.map(t.nuaaModelConfig), 'patch 与 Host 模型目录');
    for (const model of nuaa.models) {
      for (const level of ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']) {
        assert(Object.prototype.hasOwnProperty.call(model.reasoningEfforts, level),
          model.id + ' 缺少 reasoningEfforts.' + level);
      }
      equal(model.reasoningEfforts.off, null, model.id + ' off 应留空');
      equal(model.reasoningEfforts.high, 'high', model.id + ' high wire');
    }
  });
}
