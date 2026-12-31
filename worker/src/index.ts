import { WorkerConfig } from './config/WorkerConfig.js';
import type { WorkerEnv } from './config/WorkerEnv.js';
import { WorkerRouter } from './router/WorkerRouter.js';
import { InMemoryRateLimiter } from './security/InMemoryRateLimiter.js';

const sharedRateLimiter = new InMemoryRateLimiter();

/**
 * Cloudflare Workers の HTTP リクエスト受信起点（即委譲のみ）。
 */
export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return new WorkerRouter(new WorkerConfig(env), {
      rateLimiter: sharedRateLimiter,
    }).handle(request);
  },
} satisfies ExportedHandler<WorkerEnv>;
