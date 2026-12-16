'use strict';
/** Client plugin assembly: slots and components. */
const { createFallbackGate } = require('./fallback-gate.cjs');
const { createCampusChip } = require('./campus-chip.cjs');
const { createModelPicker } = require('./model-picker.cjs');

/** Build the module value returned by the DSH client factory. */
function buildClientPlugin(React, h) {
  const FallbackGate = createFallbackGate(React, h);
  const CampusChip = createCampusChip(React, h);
  const { ModelPickerMount } = createModelPicker(React, h);
  return {
    inject: ['slots'],
    apply(ctx) {
      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'nuaa-fallback-ask',
        order: 950,
      }, FallbackGate));

      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'nuaa-model-picker',
        order: 960,
      }, ModelPickerMount));

      // Composer tool row: campus/VPN lamp. Right-click opens the NUAA model
      // picker; left-click keeps the original connect/refresh behavior.
      ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
        name: 'conversation.input.left',
        id: 'nuaa-campus',
        order: 40,
      }, CampusChip));
    },
  };
}

module.exports = { buildClientPlugin };
