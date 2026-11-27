import { startWorkers } from '../start';

// The worker entry of our edition. Our registerImportSource calls go above this call, as
// start.ts requires.
startWorkers();
