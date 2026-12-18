import { IsString, MaxLength } from 'class-validator';

/** Plain text like the template's introduction; empty removes the note. */
export class WeeklyDigestNoteDto {
  @IsString()
  @MaxLength(5000)
  note: string;
}
