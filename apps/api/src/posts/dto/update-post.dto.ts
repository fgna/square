import { IsArray, IsOptional, IsString, MinLength, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** Same rules for the text as CreatePostDto — an edit must not bypass them. */
export class UpdatePostDto {
  @ApiProperty({ example: 'Hello again, community!' })
  @IsString()
  @MinLength(1)
  @MaxLength(10000)
  content: string;

  /** Replaces the post's categories when given; left out, they stay as they are. */
  @ApiPropertyOptional({ example: ['cat_growth'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  categoryIds?: string[];
}
