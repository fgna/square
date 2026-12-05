import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ALLOW_IN_CHILD_CONTEXT_KEY, childContextOf } from './child-context';

/**
 * Child context is default-deny (#113). Runs after authentication: a request
 * made with a child access token reaches only routes marked
 * AllowInChildContext(). PluginsModule marks the controllers of plugins whose
 * manifest declares "childProfiles": true. Admin, settings, export, messages,
 * the directory and any route added later answer 403, whatever the role.
 */
@Injectable()
export class ProfileContextGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{ user?: unknown }>();
    if (!childContextOf(req.user)) return true;
    const allowed = this.reflector.getAllAndOverride<boolean>(ALLOW_IN_CHILD_CONTEXT_KEY, [context.getHandler(), context.getClass()]);
    if (allowed === true) return true;
    throw new ForbiddenException('Not available for child profiles');
  }
}
