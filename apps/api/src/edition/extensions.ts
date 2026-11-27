// Every setter call of our edition goes here. It runs before the app serves a request,
// and before the first use of auth, which `extendAuth` needs.
import { setWorkspaceScim } from '@repo/auth';

setWorkspaceScim(true);
