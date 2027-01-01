'use strict';
/** Host error code -> short sentence and error normalisation for the model dialog. */

/** Turn a Host error object into the short sentence shown in the dialog. */
function describeFailure(result) {
  const value = result !== null && result !== undefined && typeof result === 'object' ? result : {};
  const error = value.error;
  switch (error) {
    case 'SETTINGS_UNAVAILABLE': return '当前环境没有 DSH 设置服务，无法读取或保存模型配置。';
    case 'PROVIDER_NOT_FOUND': return '没有在 DSH 设置中找到 NUAA provider 配置。';
    case 'SETTINGS_READ_FAILED': return '读取 DSH 设置失败。';
    case 'SETTINGS_UNSUPPORTED': return '当前 DSH 设置服务不支持保存模型配置。';
    case 'STALE': return '模型配置已被另一个页面更新，已载入最新状态，请确认后重试。';
    case 'EMPTY_SELECTION': return '至少保留一个模型。';
    case 'UNKNOWN_MODEL': return '选择中包含未知的 NUAA 模型。';
    case 'INVALID_SELECTION': return '模型选择格式无效。';
    case 'INVALID_REVISION': return '模型配置版本无效，请重新载入。';
    case 'INVALID_REASONING': return '默认思考档位无效。';
    case 'INVALID_SETTINGS': return '模型设置格式无效。';
    case 'MODEL_NOT_ENABLED': return '只能修改已接入模型的设置。';
    case 'INVALID_CONTEXT_WINDOW': return '上下文长度必须是正整数。';
    case 'INVALID_MAX_TOKENS': return '最大输出长度必须是正整数。';
    case 'CONTEXT_WINDOW_TOO_LARGE': return '上下文长度超过该模型目录标称上限'
      + (Number.isFinite(value.limit) ? '（' + String(value.limit) + '）' : '') + '。';
    case 'MAX_TOKENS_TOO_LARGE': return '最大输出长度超过该模型目录标称上限'
      + (Number.isFinite(value.limit) ? '（' + String(value.limit) + '）' : '') + '。';
    case 'MAX_TOKENS_EXCEEDS_CONTEXT': return '最大输出长度必须小于上下文长度。';
    case 'SAVE_FAILED': return '保存失败：' + (typeof value.message === 'string' && value.message ? value.message : 'DSH 设置写入被拒绝');
    case 'LOAD_FAILED': return '读取模型状态失败：' + (typeof value.message === 'string' && value.message ? value.message : '请求未成功');
    case 'BAD_RESPONSE': return 'Host 返回了无法解析的响应。';
    case 'NO_KEY': return '未配置网关 Key，无法从网关拉取。';
    case 'BAD_BASE_URL': return '网关 baseURL 无效。';
    case 'TIMEOUT': return '从网关拉取超时，请检查校园网/VPN 后重试。';
    case 'BAD_JSON': return '网关返回了无法解析的 JSON。';
    case 'EMPTY_CATALOG': return '网关没有返回可用模型。';
    case 'RESPONSE_TOO_LARGE': return '网关返回的模型目录过大。';
    case 'FETCH_FAILED': return '拉取失败：' + (typeof value.message === 'string' && value.message ? value.message : '请求未成功');
    case 'INVALID_LOCKS': return '设置锁格式无效。';
    case 'LOCK_WRITE_FAILED': return '保存设置锁失败：' + (typeof value.message === 'string' && value.message ? value.message : '请求未成功');
    default: break;
  }
  if (typeof error === 'string' && error.startsWith('HTTP ')) {
    const code = error.slice(5);
    if (code === '401' || code === '403') return '网关认证失败（' + error + '）。';
    if (code === '483') return '网关返回 483（可能需要校园网/VPN）。';
    return '网关请求失败（' + error + '）。';
  }
  if (typeof value.message === 'string' && value.message !== '') return value.message;
  if (typeof error === 'string' && error !== '') return error;
  return '操作失败，请稍后重试。';
}

function failureFor(error, code) {
  if (error !== null && error !== undefined && error.body !== undefined && error.body !== null) return error.body;
  return {
    error: code,
    message: error instanceof Error ? error.message : String(error === undefined ? '未知错误' : error),
  };
}

function quotaErrorLabel(code) {
  switch (code) {
    case 'NO_KEY': return '未配置网关 Key';
    case 'BAD_BASE_URL': return 'baseURL 无效';
    case 'NO_QUOTA_SOURCE': return '没有额度读取器';
    case 'BAD_ACCOUNT': return '/v1/me 响应格式无效';
    case 'TIMEOUT': return '请求超时';
    case '': return '';
    default: return String(code);
  }
}

module.exports = { describeFailure, failureFor, quotaErrorLabel };
