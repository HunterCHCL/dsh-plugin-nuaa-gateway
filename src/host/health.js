/** Routing facts and the real gateway health probe. */
import { PRIMARY_MODEL, PRIMARY_PROVIDER, PROBE } from './constants.js';
import { state, stickySnapshot } from './state.js';
import { explainFailure } from './failures.js';
import { isAborted } from './abort.js';

/** Routing facts reported beside the probe: registered routes, default model, last fallback. */
export function routingFacts(ctx) {
  const facts = {
    providers: [],
    defaultProvider: '',
    defaultModel: '',
    lastFallback: state.lastFallback,
    sticky: stickySnapshot(),
  };
  try {
    facts.providers = ctx.llm.listProviders().map((entry) => String(entry.id));
  } catch (error) {
    facts.providers = [];
  }
  try {
    const selection = ctx.get('agentDefaultModel')?.currentSelection?.();
    if (selection !== undefined && selection !== null) {
      facts.defaultProvider = String(selection.provider ?? '');
      facts.defaultModel = String(selection.model ?? '');
    }
  } catch (error) {
    facts.defaultProvider = '';
    facts.defaultModel = '';
  }
  return facts;
}

/** Probe the gateway route through the harness LLM service. */
export async function probeGateway(ctx, signal) {
  const started = Date.now();
  const facts = routingFacts(ctx);
  const abortedResult = (finish = 'aborted') => ({
    ...facts,
    ok: false,
    model: PRIMARY_MODEL,
    ms: Date.now() - started,
    finish,
    error: 'ABORTED',
  });
  if (isAborted(signal)) return abortedResult();
  let finish = 'unknown';
  let text = '';
  try {
    const stream = ctx.llm.stream({
      provider: PRIMARY_PROVIDER,
      model: PRIMARY_MODEL,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'ping' }] }],
      maxTokens: 96,
      [PROBE]: true,
      ...(signal === undefined || signal === null ? {} : { signal }),
    });
    for await (const chunk of stream) {
      if (isAborted(signal)) return abortedResult();
      if (chunk.type === 'text-delta') text += chunk.text;
      if (chunk.type === 'finish') {
        finish = chunk.reason?.kind ?? 'unknown';
        if (chunk.reason?.kind === 'error') {
          const failure = chunk.reason.failure;
          return {
            ...facts,
            ok: false,
            model: PRIMARY_MODEL,
            ms: Date.now() - started,
            finish,
            error: explainFailure(failure),
          };
        }
        if (chunk.reason?.kind === 'aborted') return abortedResult(finish);
        break;
      }
    }
    if (isAborted(signal)) return abortedResult();
    return {
      ...facts,
      ok: true,
      model: PRIMARY_MODEL,
      ms: Date.now() - started,
      finish,
      text: text.slice(0, 40),
    };
  } catch (error) {
    return {
      ...facts,
      ok: false,
      model: PRIMARY_MODEL,
      ms: Date.now() - started,
      finish,
      error: isAborted(signal) ? 'ABORTED' : (error instanceof Error ? error.message : String(error)),
    };
  }
}
