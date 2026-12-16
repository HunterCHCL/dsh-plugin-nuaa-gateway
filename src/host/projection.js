/** Cross-provider history projection for the official fallback route. */
import { FALLBACK_MODEL, FALLBACK_PROVIDER } from './constants.js';

/** The hint appended to the fallback request's system prompt. */
export function switchNotice(detail) {
  return '\n\n[自动切换] 首选网关 NUAA 本次调用失败（' + detail + '）。' +
    '系统已自动改用 ' + FALLBACK_PROVIDER + '/' + FALLBACK_MODEL + ' 继续本次回答。' +
    '请务必在回答开头用一句中文告诉用户：NUAA 网关不可用、已自动切换，并给出失败原因代码。';
}

/**
 * Build a fallback request that another provider can actually accept.
 *
 * Assistant history carries reasoning blocks and the replay envelope recorded
 * for the primary provider. Keep only text and tool calls for the assistant
 * messages, keep provider/model on the source (required by DSH) and drop the
 * replay envelope; DSH itself also strips replay state when adapters differ.
 * @param options - the original generation options.
 * @param detail - the primary failure summary, used for the switch notice.
 */
export function fallbackOptionsFor(options, detail) {
  const mapped = Array.isArray(options.messages)
    ? options.messages.map((message) => {
      if (message === null || typeof message !== 'object') return message;
      if (message.role !== 'assistant') return message;
      const content = Array.isArray(message.content)
        ? message.content.filter((block) => block !== null && typeof block === 'object' &&
          (block.type === 'text' || block.type === 'tool-call'))
        : [];
      if (content.length === 0) return undefined;
      const src = message.source !== null && typeof message.source === 'object' ? message.source : null;
      const source = src === null
        ? undefined
        : {
          kind: src.kind,
          ...(typeof src.provider === 'string' ? { provider: src.provider } : {}),
          ...(typeof src.model === 'string' ? { model: src.model } : {}),
        };
      return {
        ...message,
        content,
        ...(source === undefined ? {} : { source }),
      };
    }).filter((message) => message !== undefined)
    : [];
  // Dropping an assistant message also drops the tool calls it declared, so any
  // tool result left behind has no matching call and the provider rejects the
  // whole request. Keep only results whose call survived this projection.
  const declared = declaredToolCallIds(mapped);
  const messages = mapped.filter((message) => keepsToolResult(message, declared));
  const system = typeof options.system === 'string' ? options.system : '';
  return {
    ...options,
    provider: FALLBACK_PROVIDER,
    model: FALLBACK_MODEL,
    messages,
    // Tool history may also reference primary-provider state; a fresh list is
    // derived from the sanitized messages by the adapter itself.
    toolHistory: undefined,
    system: system + switchNotice(detail),
  };
}

/** Whether a failure looks like a provider rejecting foreign history. */
export function isHistoryRejection(failure) {
  if (failure === null || typeof failure !== 'object') return false;
  const code = typeof failure.code === 'string' ? failure.code.toUpperCase() : '';
  const message = typeof failure.message === 'string' ? failure.message : '';
  if (code === 'INVALID_REQUEST' || code === 'BAD_REQUEST') return true;
  return message.includes('thinking') || message.includes('content[]') || message.includes('passed back');
}

/**
 * Tool-call ids that the assistant messages in messages still declare.
 * @param messages - the messages that will actually be sent.
 */
export function declaredToolCallIds(messages) {
  const ids = new Set();
  for (const message of messages) {
    if (message === null || typeof message !== 'object') continue;
    if (message.role !== 'assistant' || !Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (block !== null && typeof block === 'object' && block.type === 'tool-call' &&
        typeof block.id === 'string') ids.add(block.id);
    }
  }
  return ids;
}

/** Whether a message may stay once the given tool calls survive (non-tool always may). */
export function keepsToolResult(message, declared) {
  if (message === null || typeof message !== 'object') return false;
  if (message.role !== 'tool') return true;
  const id = typeof message.toolCallId === 'string' ? message.toolCallId : '';
  return id !== '' && declared.has(id);
}

/**
 * Last-resort projection: keep only text so a provider that refuses any
 * assistant-side structure can still answer the current question.
 * Tool output is folded into user text instead of being dropped.
 * @param messages - already-sanitized request messages.
 */
export function textOnlyMessages(messages) {
  if (!Array.isArray(messages)) return messages;
  const kept = [];
  for (const message of messages) {
    if (message === null || typeof message !== 'object') continue;
    if (message.role === 'assistant') continue;
    const text = [];
    if (Array.isArray(message.content)) {
      for (const block of message.content) {
        if (block === null || typeof block !== 'object') continue;
        if (block.type === 'text' && typeof block.text === 'string' && block.text !== '') text.push(block.text);
      }
    } else if (typeof message.content === 'string' && message.content !== '') {
      text.push(message.content);
    }
    if (text.length === 0) continue;
    const body = text.join('\n');
    kept.push({
      role: message.role === 'tool' ? 'user' : message.role,
      content: [{ type: 'text', text: message.role === 'tool' ? '[tool result]\n' + body : body }],
    });
  }
  return kept;
}
