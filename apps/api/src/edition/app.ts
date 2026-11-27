import './extensions';
import { app } from '../app';
import { editionRoutes } from './routes';

// The core app with our edition on it. The server entry and the test preload both import
// this, so the tests drive the app that runs.
app.use(editionRoutes);

export { app };
