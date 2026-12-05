import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { PROFILE_AVATARS, type ProfileAvatar } from '../child-context';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
// Letters, digits, spaces and a few name characters; no addresses, links or control characters.
const PROFILE_NAME = /^[\p{L}\p{N}][\p{L}\p{N} .'-]*$/u;

/** The adult re-enters the account password for every family change. */
export class FamilyPasswordDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password: string;
}

export class CreateProfileDto extends FamilyPasswordDto {
  @ApiProperty({ description: 'Display name, 1-30 characters' })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(30)
  @Matches(PROFILE_NAME, { message: 'name may contain letters, digits, spaces and . \' -' })
  name: string;

  @ApiProperty({ enum: PROFILE_AVATARS })
  @IsIn(PROFILE_AVATARS)
  avatar: ProfileAvatar;
}

export class UpdateProfileDto extends FamilyPasswordDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(30)
  @Matches(PROFILE_NAME, { message: 'name may contain letters, digits, spaces and . \' -' })
  name?: string;

  @ApiPropertyOptional({ enum: PROFILE_AVATARS })
  @IsOptional()
  @IsIn(PROFILE_AVATARS)
  avatar?: ProfileAvatar;

  @ApiPropertyOptional({ description: 'false deactivates the profile at once' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class SelectProfileDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  profileId: string;
}
