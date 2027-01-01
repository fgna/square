import { parseCapabilities as parseApi } from '../apps/api/src/config/capabilities.ts';
import { parseCapabilities as parseWeb } from '../apps/web/src/lib/capabilities.ts';

const api = [...parseApi(process.env.SQUARE_CAPABILITIES)].sort();
const web = [...parseWeb(process.env.NEXT_PUBLIC_SQUARE_CAPABILITIES)].sort();
if (JSON.stringify(api) !== JSON.stringify(web)) {
  console.error('Capability configuration differs between API and Web. Set SQUARE_CAPABILITIES and NEXT_PUBLIC_SQUARE_CAPABILITIES to the same allowlist.');
  process.exitCode = 1;
} else {
  console.log('Capability configuration matches:', api.join(',') || '(identity only)');
}
