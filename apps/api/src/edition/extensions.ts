// Every setter call of our edition goes here. It runs before the app serves a request,
// and before the first use of auth, which `extendAuth` needs.
import { setExtraIntegrations } from '@repo/agent-tools';
import { setWorkspaceScim } from '@repo/auth';
import { exaIntegration } from './integrations/exa';

setWorkspaceScim(true);
setExtraIntegrations([exaIntegration()]);
