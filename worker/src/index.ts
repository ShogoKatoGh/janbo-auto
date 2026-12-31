import { WorkerConfig } from './config/WorkerConfig.js';
import type { WorkerEnv } from './config/WorkerEnv.js';
import { WorkerRouter } from './router/WorkerRouter.js';
import { InMemoryIdempotencyStore } from './security/InMemoryIdempotencyStore.js';
import { InMemoryRateLimiter } from './security/InMemoryRateLimiter.js';

export { GameSessionRoom } from './durable/GameSessionRoom.js';

const sharedRateLimiter = new InMemoryRateLimiter();
const sharedIdempotencyStore = new InMemoryIdempotencyStore();

/**
 * Cloudflare Workers の HTTP リクエスト受信起点（即委譲のみ）。
 */
export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return new WorkerRouter(new WorkerConfig(env), {
      rateLimiter: sharedRateLimiter,
      idempotencyStore: sharedIdempotencyStore,
    }).handle(request);
  },
} satisfies ExportedHandler<WorkerEnv>;
