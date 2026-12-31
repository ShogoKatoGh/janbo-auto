import { WorkerConfig } from './config/WorkerConfig.js';
import type { WorkerEnv } from './config/WorkerEnv.js';
import { WorkerRouter } from './router/WorkerRouter.js';

/**
 * Cloudflare Workers の HTTP リクエスト受信起点（即委譲のみ）。
 */
export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return new WorkerRouter(new WorkerConfig(env)).handle(request);
  },
} satisfies ExportedHandler<WorkerEnv>;
