import { Body, Controller, INestApplication, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { emptyBody } from './empty-body';

@Controller('probe')
class ProbeController {
  @Post() read(@Body() body: { name?: string }) { return { name: body.name ?? null }; }
}

describe('requests without a body', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = (await Test.createTestingModule({ controllers: [ProbeController] }).compile()).createNestApplication();
    app.use(emptyBody);
    await app.init();
  });
  afterAll(() => app.close());

  it('reach the handler with an empty object, and sent bodies are still read', async () => {
    const http = request(app.getHttpServer());
    expect((await http.post('/probe').expect(201)).body).toEqual({ name: null });
    expect((await http.post('/probe').send({ name: 'x' }).expect(201)).body).toEqual({ name: 'x' });
    expect((await http.post('/probe').type('form').send('name=y').expect(201)).body).toEqual({ name: 'y' });
  });
});
