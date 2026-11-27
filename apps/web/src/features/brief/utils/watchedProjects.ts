// The shell and every open screen share one /sync/rev request, which the api refuses above 20
// scopes. The Brief watches at most this many projects, leaving room for the others.
export const MAX_WATCHED_PROJECTS = 10;

export const watchedProjectIds = (ids: number[]): number[] => ids.slice(0, MAX_WATCHED_PROJECTS);
