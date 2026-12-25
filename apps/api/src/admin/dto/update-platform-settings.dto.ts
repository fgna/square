import { IsString, IsOptional, IsBoolean, IsUrl, IsIn, MaxLength, Matches, ValidateIf } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdatePlatformSettingsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  platformName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  logoUrl?: string;

  /** Page for visitors without an invitation (https); null or "" removes it. */
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  joinUrl?: string | null;

  /** Square home-screen icon: an own upload ("/uploads/…"), or null/"" to remove it. */
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  appIconUrl?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'primaryColor must be a hex colour (#rrggbb)' })
  primaryColor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'accentColor must be a hex colour (#rrggbb)' })
  accentColor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowSignups?: boolean;

  @ApiPropertyOptional({ description: 'Sign-ups without an invitation confirm their email before the account is created' })
  @IsOptional()
  @IsBoolean()
  requireEmailVerification?: boolean;

  @ApiPropertyOptional({ enum: ['REQUIRED', 'OPTIONAL', 'DISABLED'] })
  @IsOptional()
  @IsIn(['REQUIRED', 'OPTIONAL', 'DISABLED'])
  onboardingMode?: 'REQUIRED' | 'OPTIONAL' | 'DISABLED';

  @ApiPropertyOptional({ description: 'Show an optional informational privacy notice; not a consent mechanism' })
  @IsOptional()
  @IsBoolean()
  privacyNoticeEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Version of the privacy notice, e.g. a date. A new value asks every member again; empty records nothing' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  privacyNoticeVersion?: string | null;

  @ApiPropertyOptional({ description: 'Show the public Android app download entry (off by default)' })
  @IsOptional()
  @IsBoolean()
  androidAppDownloadEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Public HTTPS APK download URL; empty or null removes it when disabled' })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  androidAppDownloadUrl?: string | null;

  @ApiPropertyOptional({ description: 'Loom, Vimeo or YouTube link for new members; empty or null removes it' })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(500)
  welcomeVideoUrl?: string | null;

  @ApiPropertyOptional({ description: 'Public trailer on the landing page: uploaded video or Loom, Vimeo or YouTube link; empty or null removes it' })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(500)
  trailerVideoUrl?: string | null;

  @ApiPropertyOptional({ description: 'Send members a daily journal reminder (off by default)' })
  @IsOptional()
  @IsBoolean()
  journalReminders?: boolean;

  @ApiPropertyOptional({ description: 'Default reminder time in the platform time zone, "HH:MM"' })
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'journalReminderTime must be HH:MM' })
  journalReminderTime?: string;
}
