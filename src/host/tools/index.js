/** Tool registry assembly: gateway tools + campus tools. */
import { registerGatewayTools } from './gateway-tools.js';
import { registerCampusTools } from './campus-tools.js';

/** Register the five diagnostic/routing tools. */
export function registerTools(ctx, config) {
  registerGatewayTools(ctx);
  registerCampusTools(ctx, config);
}
