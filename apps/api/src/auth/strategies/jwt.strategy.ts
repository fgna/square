import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../prisma/prisma.service';
import { CHILD_CONTEXT, DEVICE_IDLE_LIMIT_MS } from '../../family/child-context';

export interface JwtPayload {
  sub: string;
  email?: string;
  role: string;
  /** Issued-at (seconds), set by jsonwebtoken on every signed token. */
  iat?: number;
  /** Child access tokens (#113): guardian, device, device version and context. */
  act?: string;
  dev?: string;
  cv?: number;
  ctx?: string;
}

/**
 * True when a token with this `iat` was issued after the password change.
 * `iat` has one-second resolution, so a token from the same second as the
 * change is treated as older (rejected): safe side, at the cost of a sign-in
 * in that exact second having to be repeated.
 */
export function issuedAfter(iat: number | undefined, changedAt: Date): boolean {
  return typeof iat === 'number' && iat * 1000 > changedAt.getTime();
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(private prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: process.env.JWT_SECRET || 'default-secret',
    });
  }

  async validate(payload: JwtPayload) {
    if (payload.ctx !== undefined) {
      if (payload.ctx !== 'child') throw new UnauthorizedException('Invalid token');
      return this.validateChild(payload);
    }
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, name: true, role: true, isActive: true, avatarUrl: true, membershipTier: true, passwordChangedAt: true, accessTokensNotBefore: true, accountType: true },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('User not found or inactive');
    }
    // A managed profile acts only through a child access token (#113).
    if (user.accountType === 'MANAGED_PROFILE') throw new UnauthorizedException('Invalid token');

    const { passwordChangedAt, accessTokensNotBefore, accountType: _accountType, ...current } = user;
    if (passwordChangedAt && !issuedAfter(payload.iat, passwordChangedAt)) {
      throw new UnauthorizedException('Session invalidated');
    }
    // #113: a device entered family mode. Adult tabs that still hold an access
    // token must stop now; other devices get a new one from their refresh cookie.
    if (accessTokensNotBefore && !issuedAfter(payload.iat, accessTokensNotBefore)) {
      throw new UnauthorizedException('Session invalidated');
    }

    return { ...current, profile: { managed: false } };
  }

  /**
   * Child access token (#113). Every claim is checked against the database:
   * the profile belongs to the guardian, the guardian is active and has not
   * reset the password since, and the device still has exactly this profile
   * selected at this version. A switch bumps the version, so a request still
   * carrying the previous child's token is rejected instead of writing as them.
   */
  private async validateChild(payload: JwtPayload) {
    const { sub, act, dev, cv, iat } = payload;
    if (!sub || !act || !dev || !Number.isInteger(cv) || payload.role !== 'MEMBER') {
      throw new UnauthorizedException('Invalid token');
    }
    const [child, guardian, device] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: sub },
        select: { id: true, name: true, avatarUrl: true, membershipTier: true, isActive: true, accountType: true, guardianId: true },
      }),
      this.prisma.user.findUnique({ where: { id: act }, select: { isActive: true, accountType: true, passwordChangedAt: true } }),
      this.prisma.profileDevice.findUnique({ where: { id: dev }, select: { guardianId: true, activeId: true, version: true, revokedAt: true, lastSeenAt: true, createdAt: true } }),
    ]);
    if (!child?.isActive || child.accountType !== 'MANAGED_PROFILE' || child.guardianId !== act) {
      throw new UnauthorizedException('Profile unavailable');
    }
    if (!guardian?.isActive || guardian.accountType === 'MANAGED_PROFILE') throw new UnauthorizedException('Profile unavailable');
    if (guardian.passwordChangedAt && (!issuedAfter(iat, guardian.passwordChangedAt) || device?.createdAt <= guardian.passwordChangedAt)) {
      throw new UnauthorizedException('Session invalidated');
    }
    if (!device || device.revokedAt || device.guardianId !== act || device.activeId !== sub || device.version !== cv ||
        Date.now() - device.lastSeenAt.getTime() > DEVICE_IDLE_LIMIT_MS) {
      throw new UnauthorizedException('Profile switched or device signed out');
    }
    const user = {
      id: child.id,
      email: null,
      name: child.name,
      role: 'MEMBER',
      avatarUrl: child.avatarUrl,
      membershipTier: child.membershipTier,
      profile: { managed: true },
    };
    Object.defineProperty(user, CHILD_CONTEXT, { value: { guardianId: act, deviceId: dev }, enumerable: false });
    return user;
  }
}
