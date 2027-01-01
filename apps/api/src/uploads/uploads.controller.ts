import {
  Controller,
  Post,
  Delete,
  Param,
  UseGuards,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { UploadsService } from './uploads.service';
import { WriteLimit } from '../common/decorators/write-limit.decorator';

@Controller('uploads')
@UseGuards(JwtAuthGuard)
export class UploadsController {
  constructor(private readonly uploads: UploadsService) {}

  @Post('image')
  @WriteLimit(30)
  @UseInterceptors(FileInterceptor('file', { storage: undefined, limits: { fileSize: 10 * 1024 * 1024 } }))
  uploadImage(
    @CurrentUser() user: { id: string; role: string },
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.uploads.uploadImage(user.id, file, user.role);
  }

  @Post('file')
  @WriteLimit(30)
  @UseInterceptors(FileInterceptor('file', { storage: undefined, limits: { fileSize: 50 * 1024 * 1024 } }))
  uploadFile(
    @CurrentUser() user: { id: string; role: string },
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.uploads.uploadFile(user.id, file, user.role);
  }

  @Delete('*key')
  deleteUpload(
    @Param('key') key: string[],
    @CurrentUser() user: { id: string; role: string },
  ) {
    return this.uploads.deleteUpload(key.join('/'), user.id, user.role);
  }
}
