import { CanActivate, ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';
import { disabledApiCapability, instanceCapabilities } from './capabilities';

/** Enforced before controller handlers, including direct HTTP/API access. */
@Injectable()
export class CapabilityGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{ originalUrl?: string; url: string; path?: string }>();
    // Both: middleware may rewrite url (and path), and the raw URL can hide the
    // path the router matched, for example behind a fragment or as an absolute URL.
    for (const path of [req.originalUrl ?? req.url, req.path]) {
      if (path && disabledApiCapability(path, instanceCapabilities)) throw new NotFoundException('Capability unavailable');
    }
    return true;
  }
}
