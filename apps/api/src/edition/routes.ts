import { Elysia } from 'elysia';
import { workspaceDashboardRoutes } from './workspace-dashboard';

// The routes of our edition, mounted on the core app beside the planner.
export const editionRoutes = new Elysia({ name: 'edition' }).use(workspaceDashboardRoutes);
