import { Redis } from "ioredis";

export function redis(url = process.env.REDIS_URL) {
  if (!url) throw new Error("REDIS_URL is required");
  return new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 4000,
  });
}

export const eventChannel = () =>
  `${process.env.QUEUE_PREFIX ?? "supportflow"}-notifications`;
