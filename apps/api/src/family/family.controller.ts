import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Req, Res, SetMetadata } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { IS_PUBLIC_KEY } from '../auth/guards/jwt-auth.guard';
import { AuthService } from '../auth/auth.service';
import { REFRESH_COOKIE, clearRefreshCookie, setRefreshCookie } from '../auth/refresh-cookie';
import { AllowInChildContext, DEVICE_IDLE_LIMIT_MS, FAMILY_COOKIE, FAMILY_COOKIE_PATH } from './child-context';
import { CreateProfileDto, FamilyPasswordDto, SelectProfileDto, UpdateProfileDto } from './dto/family.dto';
import { FamilyService } from './family.service';

const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

function familyCookie(res: Response, token: string | null) {
  const options = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict' as const, path: FAMILY_COOKIE_PATH };
  if (token) res.cookie(FAMILY_COOKIE, token, { ...options, maxAge: DEVICE_IDLE_LIMIT_MS });
  else res.clearCookie(FAMILY_COOKIE, options);
}

const deviceToken = (req: Request) => (req as Request & { cookies?: Record<string, string> }).cookies?.[FAMILY_COOKIE];

/**
 * Managed child profiles (#113). Routes under /api/family exist only when the
 * instance lists the managed-profiles capability (CapabilityGuard answers 404).
 *
 * Adult routes need a normal member session and are denied in child context.
 * Device routes are authenticated by the httpOnly family cookie instead.
 */
@ApiTags('family')
@Controller('family')
export class FamilyController {
  constructor(private family: FamilyService, private auth: AuthService) {}

  @Get('profiles')
  @ApiOperation({ summary: 'List my child profiles' })
  listProfiles(@CurrentUser('id') guardianId: string) {
    return this.family.listProfiles(guardianId);
  }

  @Post('profiles')
  @Throttle({ auth: { limit: 10, ttl: 900_000 } })
  @ApiOperation({ summary: 'Create a child profile (no email, no password)' })
  createProfile(@CurrentUser('id') guardianId: string, @Body() dto: CreateProfileDto) {
    return this.family.createProfile(guardianId, dto.password, dto.name, dto.avatar);
  }

  @Patch('profiles/:id')
  @Throttle({ auth: { limit: 10, ttl: 900_000 } })
  @ApiOperation({ summary: 'Rename, change avatar, or deactivate a child profile' })
  updateProfile(@CurrentUser('id') guardianId: string, @Param('id') id: string, @Body() dto: UpdateProfileDto) {
    return this.family.updateProfile(guardianId, id, dto.password, { name: dto.name, avatar: dto.avatar, isActive: dto.isActive });
  }

  @Delete('profiles/:id')
  @Throttle({ auth: { limit: 10, ttl: 900_000 } })
  @ApiOperation({ summary: 'Delete a child profile and its data' })
  deleteProfile(@CurrentUser('id') guardianId: string, @Param('id') id: string, @Body() dto: FamilyPasswordDto) {
    return this.family.deleteProfile(guardianId, id, dto.password);
  }

  @Post('devices')
  @Throttle({ auth: { limit: 10, ttl: 900_000 } })
  @ApiOperation({ summary: 'Turn this device into a family device' })
  async startFamilyDevice(
    @CurrentUser('id') guardianId: string,
    @Body() dto: FamilyPasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { token, deviceId } = await this.family.startFamilyDevice(guardianId, dto.password);
    // The adult session ends on this device: only the family cookie remains.
    const refresh = (req as Request & { cookies?: Record<string, string> }).cookies?.[REFRESH_COOKIE];
    if (refresh) await this.auth.logout(refresh);
    clearRefreshCookie(res);
    familyCookie(res, token);
    return { deviceId };
  }

  @Get('devices')
  @ApiOperation({ summary: 'List my family devices' })
  listDevices(@CurrentUser('id') guardianId: string) {
    return this.family.listDevices(guardianId);
  }

  @Delete('devices/:id')
  @ApiOperation({ summary: 'Sign out a family device' })
  revokeDevice(@CurrentUser('id') guardianId: string, @Param('id') id: string) {
    return this.family.revokeDevice(guardianId, id);
  }

  // ── Family device: authenticated by the httpOnly family cookie ───────────

  @Get('devices/current')
  @Public()
  @AllowInChildContext()
  @ApiOperation({ summary: 'Profiles to pick on this family device' })
  current(@Req() req: Request) {
    return this.family.deviceState(deviceToken(req));
  }

  @Post('devices/current/select')
  @Public()
  @AllowInChildContext()
  @HttpCode(HttpStatus.OK)
  @Throttle({ auth: { limit: 60, ttl: 900_000 } })
  @ApiOperation({ summary: 'Pick a profile on this family device' })
  select(@Req() req: Request, @Body() dto: SelectProfileDto) {
    return this.family.select(deviceToken(req), dto.profileId);
  }

  @Post('devices/current/refresh')
  @Public()
  @AllowInChildContext()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'New access token for the active profile' })
  refresh(@Req() req: Request) {
    return this.family.refresh(deviceToken(req));
  }

  @Post('devices/current/picker')
  @Public()
  @AllowInChildContext()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Back to the profile picker' })
  picker(@Req() req: Request) {
    return this.family.picker(deviceToken(req));
  }

  @Post('devices/current/unlock')
  @Public()
  @AllowInChildContext()
  @HttpCode(HttpStatus.OK)
  @Throttle({ auth: { limit: 10, ttl: 900_000 } })
  @ApiOperation({ summary: 'Parent unlock: back to the adult account' })
  async unlock(@Req() req: Request, @Body() dto: FamilyPasswordDto, @Res({ passthrough: true }) res: Response) {
    const userAgent = req.headers['user-agent'] || '';
    const ip = req.ip || '';
    const fingerprint = userAgent || ip ? AuthService.computeFingerprint(userAgent, ip) : undefined;
    const session = await this.family.unlock(deviceToken(req), dto.password, fingerprint);
    familyCookie(res, null);
    setRefreshCookie(res, session.refreshToken);
    const { refreshToken: _refresh, ...body } = session;
    return body;
  }
}
