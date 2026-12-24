import { CanActivate, ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { UploadsController } from './uploads.controller';
import { UploadsService } from './uploads.service';

const deleteUpload = vi.fn(async () => ({ message: 'Upload deleted' }));
const signedIn: CanActivate = {
  canActivate: (context: ExecutionContext) => { context.switchToHttp().getRequest().user = { id: 'm1', role: 'MEMBER' }; return true; },
};
let app: INestApplication;
beforeAll(async () => {
  app = (await Test.createTestingModule({ controllers: [UploadsController], providers: [{ provide: UploadsService, useValue: { deleteUpload } }] })
    .overrideGuard(JwtAuthGuard).useValue(signedIn).compile()).createNestApplication();
  await app.init();
});
beforeEach(() => deleteUpload.mockClear());
afterAll(() => app.close());

it.each(['/uploads/uploads/m1/a.pdf', '/uploads/uploads%2Fm1%2Fa.pdf'])('deletes by the whole key: %s', async (path) => {
  await request(app.getHttpServer()).delete(path).expect(200);
  expect(deleteUpload).toHaveBeenCalledWith('uploads/m1/a.pdf', 'm1', 'MEMBER');
});
