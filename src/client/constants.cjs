'use strict';
/** Shared Client-side constants. */
const ASK_PATH = '/api/nuaa-gateway/ask';
const CAMPUS_PATH = '/api/nuaa-gateway/campus';
const MODELS_PATH = '/api/nuaa-gateway/models';
const MODELS_FETCH_PATH = '/api/nuaa-gateway/models/fetch';
const MODEL_LOCKS_PATH = '/api/nuaa-gateway/models/locks';
const USAGE_PATH = '/api/nuaa-gateway/usage';
const PRICE_BOOK_PATH = '/api/nuaa-gateway/prices';
const PRICE_SCHEDULES_PATH = '/api/nuaa-gateway/schedules';
const OPEN_MODELS_EVENT = 'nuaa-gateway:open-models';
const MODELS_CHANGED_EVENT = 'nuaa-gateway:models-changed';
const POLL_MS = 1500;
const MUTE_MS = 30 * 60 * 1000;
const MUTE_KEY_PREFIX = 'nuaa-gateway.mutedUntil:';
const CAMPUS_POLL_MS = 30000;

module.exports = {
  ASK_PATH,
  CAMPUS_PATH,
  MODELS_PATH,
  MODELS_FETCH_PATH,
  MODEL_LOCKS_PATH,
  USAGE_PATH,
  PRICE_BOOK_PATH,
  PRICE_SCHEDULES_PATH,
  OPEN_MODELS_EVENT,
  MODELS_CHANGED_EVENT,
  POLL_MS,
  MUTE_MS,
  MUTE_KEY_PREFIX,
  CAMPUS_POLL_MS,
};
