import { startJobEnvMove } from '@repo/db';
import { app } from './app';
import { startBackgroundJobs } from '../background';

// The server entry of our edition. It starts what src/index.ts starts.
app.listen(Number(process.env.API_PORT ?? 3000));

startJobEnvMove('api');
startBackgroundJobs();

console.log(`🦊 API running at http://${app.server?.hostname}:${app.server?.port}`);
