import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../prisma/prisma.service';

export interface JwtPayload {
  sub: string;
  email: string;
  role: string;
  /** Issued-at (seconds), set by jsonwebtoken on every signed token. */
  iat?: number;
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
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, name: true, role: true, isActive: true, avatarUrl: true, membershipTier: true, passwordChangedAt: true },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('User not found or inactive');
    }

    const { passwordChangedAt, ...current } = user;
    if (passwordChangedAt && !issuedAfter(payload.iat, passwordChangedAt)) {
      throw new UnauthorizedException('Session invalidated');
    }

    return current;
  }
}
