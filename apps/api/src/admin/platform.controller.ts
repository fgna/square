import { Controller, Get, SetMetadata } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IS_PUBLIC_KEY } from '../auth/guards/jwt-auth.guard';
import { toVideoEmbed } from '../courses/video-url';
import { PrismaService } from '../prisma/prisma.service';
import { signUploadPath } from '../uploads/attachment-links';
import { absoluteUploadUrl } from '../uploads/public-url';
import { isHostedVideo } from '../videos/hosted-video';
import { androidAppDownloadUrl } from '@community/shared/android-app-download';

/**
 * Name, logo and app icon of the platform, for the sidebar, the sign-in page
 * and the home-screen icon, and whether anyone may sign up (the registration
 * page shows a notice instead of the form when not). Public because the sign-in page is shown before anyone
 * is signed in; it exposes nothing beyond what those pages display.
 */
@ApiTags('platform')
@Controller('platform')
export class PlatformController {
  constructor(private prisma: PrismaService) {}

  @Get('branding')
  @SetMetadata(IS_PUBLIC_KEY, true)
  @ApiOperation({ summary: 'Platform name, logo, app icon and whether sign-ups are open' })
  async branding() {
    const settings = await this.prisma.platformSettings.findUnique({
      where: { id: 'default' },
      select: { platformName: true, logoUrl: true, appIconUrl: true, allowSignups: true, joinUrl: true, privacyNoticeEnabled: true, privacyNoticeVersion: true, onboardingMode: true,
        androidAppDownloadEnabled: true, androidAppDownloadUrl: true, trailerVideoUrl: true },
    });
    return {
      platformName: settings?.platformName ?? 'Community',
      logoUrl: settings?.logoUrl ?? null,
      appIconUrl: settings?.appIconUrl ?? null,
      allowSignups: settings?.allowSignups ?? true,
      joinUrl: settings?.joinUrl ?? null,
      privacyNoticeEnabled: settings?.privacyNoticeEnabled ?? false,
      privacyNoticeVersion: settings?.privacyNoticeVersion?.trim() || null,
      onboardingMode: settings?.onboardingMode ?? 'REQUIRED',
      androidAppDownloadEnabled: androidAppDownloadUrl(settings) !== null,
      androidAppDownloadUrl: androidAppDownloadUrl(settings),
      hasTrailer: !!settings?.trailerVideoUrl,
    };
  }

  /**
   * The trailer an admin set for the landing page. Asked for only when a visitor
   * taps it, so that the signed link of an uploaded video is always fresh.
   */
  @Get('trailer')
  @SetMetadata(IS_PUBLIC_KEY, true)
  @ApiOperation({ summary: 'Public trailer of the landing page, if an admin set one' })
  async trailer() {
    const settings = await this.prisma.platformSettings.findUnique({ where: { id: 'default' }, select: { trailerVideoUrl: true } });
    const url = settings?.trailerVideoUrl ?? null;
    return {
      videoEmbedUrl: url ? toVideoEmbed(url)?.embedUrl ?? null : null,
      videoFileUrl: isHostedVideo(url) ? absoluteUploadUrl(signUploadPath(url)) : null,
    };
  }
}
