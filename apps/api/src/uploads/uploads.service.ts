import { Injectable, BadRequestException, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { S3Service } from './s3.service';
import { randomUUID } from 'crypto';
import { decodeUploadFilename } from './decode-filename';
import { withImageExtension } from './image-extension';

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const FILE_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  // Slides and audio for course lessons.
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'audio/mpeg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  // Interactive pages (exported artifacts, workbooks) for lessons and
  // recordings: admins only, served as an isolated page (sandboxed-files.ts).
  'text/html',
];

// The stored name keeps its extension and the static route serves by
// extension, so a file must also be named like one of the allowed types.
const FILE_EXTENSIONS = /\.(pdf|docx?|xlsx?|pptx?|mp3|m4a|wav|html?)$/i;
const HTML_FILE = /\.html?$/i;

const MAX_IMAGE_SIZE = 10 * 1024 * 1024; // 10MB
const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50MB

/** What one member may store in total (UPLOAD_QUOTA_MB). Admins have no limit. */
function memberQuota(): number {
  const mb = Number(process.env.UPLOAD_QUOTA_MB);
  return (mb > 0 ? mb : 1024) * 1024 * 1024;
}

// SEC-034: Dangerous file extensions that should always be blocked
const BLOCKED_EXTENSIONS = new Set([
  '.exe', '.dll', '.bat', '.cmd', '.com', '.scr', '.pif', '.msi',
  '.sh', '.bash', '.ps1', '.vbs', '.js', '.wsh', '.wsf',
]);

// SEC-034: Magic byte signatures for validating file content matches claimed MIME type
const MAGIC_BYTES: Record<string, Buffer[]> = {
  'image/jpeg': [Buffer.from([0xFF, 0xD8, 0xFF])],
  'image/png': [Buffer.from([0x89, 0x50, 0x4E, 0x47])],
  'image/gif': [Buffer.from('GIF87a'), Buffer.from('GIF89a')],
  'image/webp': [Buffer.from('RIFF')], // RIFF....WEBP
  'application/pdf': [Buffer.from('%PDF')],
  // MP3 starts with an ID3 tag or directly with an MPEG frame sync.
  'audio/mpeg': [Buffer.from('ID3'), Buffer.from([0xFF, 0xFB]), Buffer.from([0xFF, 0xF3]), Buffer.from([0xFF, 0xF2])],
  'audio/wav': [Buffer.from('RIFF')],
  'audio/x-wav': [Buffer.from('RIFF')],
  'audio/wave': [Buffer.from('RIFF')],
};

@Injectable()
export class UploadsService {
  /** Bytes per member of uploads still being stored, so parallel ones count as well. */
  private readonly pending = new Map<string, number>();

  constructor(
    private prisma: PrismaService,
    private s3: S3Service,
  ) {}

  /**
   * SEC-034: Validate that file content magic bytes match the claimed MIME type.
   * Prevents attackers from sending executables with a spoofed Content-Type header.
   */
  private validateMagicBytes(file: Express.Multer.File): void {
    const signatures = MAGIC_BYTES[file.mimetype];
    if (signatures && file.buffer && file.buffer.length > 0) {
      const matches = signatures.some((sig) =>
        file.buffer.subarray(0, sig.length).equals(sig),
      );
      if (!matches) {
        throw new BadRequestException(
          'File content does not match declared MIME type',
        );
      }
    }
  }

  /**
   * SEC-034: Block dangerous file extensions regardless of MIME type.
   */
  private validateExtension(filename: string): void {
    const ext = filename.toLowerCase().match(/\.[^.]+$/)?.[0] || '';
    if (BLOCKED_EXTENSIONS.has(ext)) {
      throw new BadRequestException(`File extension "${ext}" is not allowed`);
    }
  }

  private async withinQuota<T>(userId: string, size: number, role: string | undefined, store: () => Promise<T>): Promise<T> {
    if (role === 'ADMIN') return store();
    const reserved = (this.pending.get(userId) ?? 0) + size;
    this.pending.set(userId, reserved);
    try {
      const { _sum } = await this.prisma.upload.aggregate({ where: { userId }, _sum: { size: true } });
      if ((_sum.size ?? 0) + reserved > memberQuota()) {
        throw new BadRequestException('Your storage is full. Delete uploads you no longer need.');
      }
      return await store();
    } finally {
      const left = (this.pending.get(userId) ?? 0) - size;
      if (left > 0) this.pending.set(userId, left);
      else this.pending.delete(userId);
    }
  }

  async uploadImage(userId: string, file: Express.Multer.File, role?: string) {
    if (!IMAGE_TYPES.includes(file.mimetype)) {
      throw new BadRequestException('Invalid image type. Allowed: jpeg, png, gif, webp');
    }
    if (file.size > MAX_IMAGE_SIZE) {
      throw new BadRequestException('Image too large. Maximum 10MB');
    }
    this.validateMagicBytes(file);
    this.validateExtension(file.originalname);
    return this.withinQuota(userId, file.size, role, () => this.processUpload(userId, file, 'uploads', (name) => withImageExtension(name, file.mimetype)));
  }

  async uploadFile(userId: string, file: Express.Multer.File, role?: string) {
    const name = decodeUploadFilename(file.originalname);
    if (!FILE_TYPES.includes(file.mimetype) || !FILE_EXTENSIONS.test(name)) {
      throw new BadRequestException('Invalid file type. Allowed: pdf, doc, docx, xls, xlsx, ppt, pptx, mp3, m4a, wav, html');
    }
    if ((file.mimetype === 'text/html' || HTML_FILE.test(name)) && role !== 'ADMIN') {
      throw new ForbiddenException('Only admins can upload HTML pages');
    }
    if (file.size > MAX_FILE_SIZE) {
      throw new BadRequestException('File too large. Maximum 50MB');
    }
    this.validateMagicBytes(file);
    this.validateExtension(file.originalname);
    return this.withinQuota(userId, file.size, role, () => this.processUpload(userId, file, this.s3.privatePrefix));
  }

  private async processUpload(userId: string, file: Express.Multer.File, prefix: string, storedName = (name: string) => name) {
    const originalName = decodeUploadFilename(file.originalname);
    const sanitized = storedName(originalName).replace(/[^a-zA-Z0-9._-]/g, '_');
    const key = `${prefix}/${userId}/${randomUUID()}-${sanitized}`;
    const url = await this.s3.upload(key, file.buffer, file.mimetype);

    const upload = await this.prisma.upload.create({
      data: {
        userId,
        key,
        filename: originalName,
        mimeType: file.mimetype,
        size: file.size,
        url,
      },
    });

    return { url: upload.url, key: upload.key, id: upload.id };
  }

  async deleteUpload(key: string, userId: string, userRole: string) {
    const upload = await this.prisma.upload.findUnique({ where: { key } });
    if (!upload) throw new NotFoundException('Upload not found');
    if (upload.userId !== userId && userRole !== 'ADMIN') {
      throw new ForbiddenException('Not authorized to delete this upload');
    }

    await this.s3.delete(key);
    await this.prisma.upload.delete({ where: { key } });
    return { message: 'Upload deleted' };
  }
}
