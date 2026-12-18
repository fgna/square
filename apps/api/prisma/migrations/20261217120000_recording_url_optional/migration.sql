-- A recording can hold only files (slides, handouts) without a video link.
ALTER TABLE "Recording" ALTER COLUMN "url" DROP NOT NULL;
