import { Throttle } from '@nestjs/throttler';

/**
 * Member content that others see, that notifies someone or fills the disk (#154):
 * at most `limit` requests in ten minutes per member, instead of the general
 * limit meant for ordinary page loads.
 */
export const WriteLimit = (limit: number) => Throttle({ default: { limit, ttl: 600_000 } });
