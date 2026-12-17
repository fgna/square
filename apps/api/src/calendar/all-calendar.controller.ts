import { Controller, Get, Post, Delete, Param, Res, Header, SetMetadata, HttpCode } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { IS_PUBLIC_KEY } from '../auth/guards/jwt-auth.guard';
import { AllCalendarService } from './all-calendar.service';

@ApiTags('calendar')
@Controller('calendar/all')
export class AllCalendarController {
  constructor(private readonly service: AllCalendarService) {}

  private links(token: string | null) {
    if (!token) return { url: null, webcalUrl: null };
    const base = (process.env.API_URL || 'http://localhost:3001').replace(/\/+$/, '');
    const url = `${base}/api/calendar/all/${token}/feed.ics`;
    return { url, webcalUrl: url.replace(/^https?:\/\//, 'webcal://') };
  }

  @Get('subscription')
  @ApiBearerAuth()
  @Header('Cache-Control', 'no-store')
  async status(@CurrentUser() user: { id: string }) {
    return this.links(await this.service.getToken(user.id));
  }

  @Post('subscription')
  @ApiBearerAuth()
  @Header('Cache-Control', 'no-store')
  async enable(@CurrentUser() user: { id: string }) {
    return this.links(await this.service.enable(user.id));
  }

  @Delete('subscription')
  @ApiBearerAuth()
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async revoke(@CurrentUser() user: { id: string }) {
    await this.service.revoke(user.id);
  }

  @Get(':token/feed.ics')
  @SetMetadata(IS_PUBLIC_KEY, true)
  @ApiExcludeEndpoint()
  async feed(@Param('token') token: string, @Res() res: Response) {
    res.setHeader('Cache-Control', 'private, no-store');
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
    const ics = await this.service.getFeed(token, appUrl);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="square-events.ics"');
    res.send(ics);
  }
}
