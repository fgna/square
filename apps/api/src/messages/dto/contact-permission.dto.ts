import { IsBoolean } from 'class-validator';

export class ContactPermissionDto {
  @IsBoolean()
  approved!: boolean;

  @IsBoolean()
  blocked!: boolean;
}
