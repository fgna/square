import { SetMetadata } from '@nestjs/common';

/**
 * A native app of a plugin signs in with an app key instead of a member's
 * session. The key is limited to one member and one plugin and reaches only
 * routes that name it here; every other route answers 403.
 */
export const APP_KEY = /^sqa_[A-Za-z0-9_-]{43}$/;
export const APP_KEY_PREFIX = 'sqa_';

export const ALLOW_APP_KEY = 'allowAppKey';
/** Marks a controller of one plugin; ANY_PLUGIN is for the Core's own "disconnect" route. */
export const AllowAppKey = (pluginId: string) => SetMetadata(ALLOW_APP_KEY, pluginId);
export const ANY_PLUGIN = '*';

export interface AppConnectionContext {
  connectionId: string;
  pluginId: string;
}

const requests = new WeakMap<object, AppConnectionContext>();
/** Set only by AppKeyGuard, never from anything a client sends. */
export const markAppRequest = (req: object, context: AppConnectionContext) => void requests.set(req, context);
export const appConnectionOf = (req: object): AppConnectionContext | undefined => requests.get(req);
