import { Injectable, ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ThrottlerGuard } from '@nestjs/throttler';
import { IS_PUBLIC_KEY } from '../../auth/guards/jwt-auth.guard';

const jwt = new JwtService({});

/**
 * Counts requests per member instead of per address, so members behind one
 * address do not share a budget and one member cannot multiply theirs by
 * changing address. This guard runs before the sign-in guard, so it reads the
 * member from a validly signed token itself: the access token on routes that
 * need a sign-in, the refresh cookie on token refresh. Public routes (sign-in,
 * registration, a forged or expired token) are counted by address.
 *
 * Set THROTTLE_DISABLE=true to bypass all throttling (integration tests);
 * production refuses to start with it.
 */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (process.env.THROTTLE_DISABLE === 'true') return true;
    return super.canActivate(context);
  }

  protected async getTracker(req: Record<string, any>, context?: ExecutionContext): Promise<string> {
    return req.user?.id ?? this.accessTokenUser(req, context) ?? refreshTokenUser(req) ?? req.ip ?? 'unknown';
  }

  private accessTokenUser(req: Record<string, any>, context?: ExecutionContext): string | undefined {
    // Never on public routes: a token must not buy sign-in attempts a second budget.
    if (!context || this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()])) return undefined;
    const [scheme, token] = String(req.headers?.authorization ?? '').split(' ');
    return scheme.toLowerCase() === 'bearer' ? verifiedUser(token, process.env.JWT_SECRET) : undefined;
  }
}

function verifiedUser(token: unknown, secret: string | undefined): string | undefined {
  if (!secret || typeof token !== 'string' || !token) return undefined;
  try {
    const payload = jwt.verify(token, { secret });
    return typeof payload?.sub === 'string' ? payload.sub : undefined;
  } catch {
    return undefined;
  }
}

function refreshTokenUser(req: Record<string, any>): string | undefined {
  // Only the refresh endpoint: a cookie must never move login or registration
  // to another budget (a new sign-up's cookie would reset the limit each time).
  const path = String(req.originalUrl ?? req.url ?? '').split('?')[0];
  if (!/\/auth\/refresh\/?$/.test(path)) return undefined;
  return verifiedUser(req.cookies?.refresh_token, process.env.JWT_REFRESH_SECRET);
}
