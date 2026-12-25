/** Tool registry assembly: gateway tools + campus tools + web tools. */
import { registerGatewayTools } from './gateway-tools.js';
import { registerCampusTools } from './campus-tools.js';
import { registerWebTools } from './web-tools.js';

/** Register the five diagnostic/routing tools plus the four open-tool tools. */
export function registerTools(ctx, config) {
  registerGatewayTools(ctx);
  registerCampusTools(ctx, config);
  registerWebTools(ctx, config);
}
