import { describe, it, expect } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateRecordingDto } from './create-recording.dto';

const errors = (body: object) => validateSync(plainToInstance(CreateRecordingDto, body)).map((e) => e.property);

describe('CreateRecordingDto', () => {
  it('accepts a recording without a video link', () => {
    expect(errors({ title: 'Werkstatt Dezember' })).toEqual([]);
  });
  it('treats an empty link as no video', () => {
    expect(errors({ title: 'A', url: '' })).toEqual([]);
    expect(errors({ title: 'A', url: '   ' })).toEqual([]);
    expect(plainToInstance(CreateRecordingDto, { title: 'A', url: '' }).url).toBeUndefined();
  });
  it('accepts a web link or a hosted video', () => {
    expect(errors({ title: 'A', url: 'https://vimeo.com/1' })).toEqual([]);
    expect(errors({ title: 'A', url: '/uploads/videos/0f8fad5b-d9cb-469f-a165-70867728950e.mp4' })).toEqual([]);
  });
  it('still refuses a link that is not a web address', () => {
    expect(errors({ title: 'A', url: 'kein link' })).toEqual(['url']);
  });
});
