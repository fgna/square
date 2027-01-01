import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../auth/guards/jwt-auth.guard';
import { ALLOW_APP_KEY, ANY_PLUGIN, APP_KEY, APP_KEY_PREFIX, markAppRequest } from './app-key';
import { AppConnectionsService } from './app-connections.service';

/**
 * Default deny for app keys. Runs before the sign-in guard, which accepts the
 * request only after this guard has checked the key.
 */
@Injectable()
export class AppKeyGuard implements CanActivate {
  constructor(private reflector: Reflector, private connections: AppConnectionsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<{ headers?: Record<string, unknown>; user?: unknown }>();
    const [scheme, key = ''] = String(req.headers?.authorization ?? '').split(' ');
    if (scheme.toLowerCase() !== 'bearer' || !key.startsWith(APP_KEY_PREFIX)) return true;
    const targets = [context.getHandler(), context.getClass()];
    // Public routes never look at the key.
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;
    const allowed = this.reflector.getAllAndOverride<string>(ALLOW_APP_KEY, targets);
    if (!allowed) throw new ForbiddenException('Not available for apps');
    if (!APP_KEY.test(key)) throw new UnauthorizedException('App not connected');
    const { user, connection } = await this.connections.authenticate(key);
    if (allowed !== ANY_PLUGIN && allowed !== connection.pluginId) throw new ForbiddenException('Not available for this app');
    req.user = user;
    markAppRequest(req, { connectionId: connection.id, pluginId: connection.pluginId });
    return true;
  }
}
