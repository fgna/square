import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import request from 'supertest';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';
import { DigestService } from '../email/digest.service';
import { DigestTemplateController } from './digest-template.controller';
import { DigestTemplateService } from './digest-template.service';

/** The weekly note over HTTP: real JWTs, the guards and the validation pipe as in main.ts. */
describe('weekly digest note HTTP', () => {
  let app: INestApplication;
  let jwt: JwtService;
  const previousSecret = process.env.JWT_SECRET;
  const secret = 'weekly-note-http-test-secret-123456789';
  const token = (id: string, role: string) => jwt.sign({ sub: id, email: id + '@example.test', role });
  const digests = {
    weeklyNote: vi.fn(async () => 'Diese Woche'),
    setWeeklyNote: vi.fn(async (note: string) => ({ note: note.trim() })),
    sendTest: vi.fn(),
  };
  const templates = { findOne: vi.fn(async () => ({ id: 'tpl' })), update: vi.fn() };

  beforeAll(async () => {
    process.env.JWT_SECRET = secret;
    const module = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret })],
      controllers: [DigestTemplateController],
      providers: [
        { provide: DigestService, useValue: digests },
        { provide: DigestTemplateService, useValue: templates },
        { provide: PrismaService, useValue: { user: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({ id: where.id, role: where.id.startsWith('admin') ? 'ADMIN' : 'MEMBER', isActive: true, accountType: 'MEMBER' })) } } },
        JwtStrategy, JwtAuthGuard, RolesGuard,
      ],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: false } }));
    app.useGlobalGuards(module.get(JwtAuthGuard), module.get(RolesGuard));
    jwt = module.get(JwtService);
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });
  beforeEach(() => vi.clearAllMocks());

  const admin = () => 'Bearer ' + token('admin-1', 'ADMIN');

  it('is answered by the note routes, not by the template routes with ":id"', async () => {
    await request(app.getHttpServer()).get('/api/digest-templates/weekly-note').set('Authorization', admin())
      .expect(200, { note: 'Diese Woche' });
    await request(app.getHttpServer()).put('/api/digest-templates/weekly-note').set('Authorization', admin())
      .send({ note: ' Neu ' }).expect(200, { note: 'Neu' });
    expect(digests.setWeeklyNote).toHaveBeenCalledWith(' Neu ');
    expect(templates.findOne).not.toHaveBeenCalled();
    expect(templates.update).not.toHaveBeenCalled();
  });

  it('is for admins only: 403 for a member (also with a forged admin claim), 401 without sign-in', async () => {
    for (const auth of ['Bearer ' + token('member-1', 'MEMBER'), 'Bearer ' + token('member-1', 'ADMIN')]) {
      await request(app.getHttpServer()).get('/api/digest-templates/weekly-note').set('Authorization', auth).expect(403);
      await request(app.getHttpServer()).put('/api/digest-templates/weekly-note').set('Authorization', auth).send({ note: 'x' }).expect(403);
    }
    await request(app.getHttpServer()).get('/api/digest-templates/weekly-note').expect(401);
    await request(app.getHttpServer()).put('/api/digest-templates/weekly-note').send({ note: 'x' }).expect(401);
    expect(digests.weeklyNote).not.toHaveBeenCalled();
    expect(digests.setWeeklyNote).not.toHaveBeenCalled();
  });

  it('accepts only { note: string } up to 5000 characters', async () => {
    const put = (body: unknown) => request(app.getHttpServer()).put('/api/digest-templates/weekly-note').set('Authorization', admin()).send(body as object);
    await put({}).expect(400);
    await put({ note: 42 }).expect(400);
    await put({ note: null }).expect(400);
    await put({ note: ['a'] }).expect(400);
    await put({ note: 'ok', extra: true }).expect(400);
    await put({ note: 'x'.repeat(5001) }).expect(400);
    expect(digests.setWeeklyNote).not.toHaveBeenCalled();
    await put({ note: 'x'.repeat(5000) }).expect(200);
    await put({ note: '' }).expect(200, { note: '' });
  });
});
