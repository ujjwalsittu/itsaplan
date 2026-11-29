// Every setter call of our edition goes here. It runs before the app serves a request,
// and before the first use of auth, which `extendAuth` needs.
import { setExtraIntegrations } from '@repo/agent-tools';
import { setWorkspaceScim } from '@repo/auth';
import { setScimEmailPolicy } from '#modules/scim/email-policy';
import { setRunRefusal } from '#modules/agents/core/run-refusal';
import { refusalFor } from './ai-budgets/service';
import { exaIntegration } from './integrations/exa';
import { workspaceScimEmailPolicy } from './scim-email-policy';

setWorkspaceScim(true);
setScimEmailPolicy(workspaceScimEmailPolicy);
setExtraIntegrations([exaIntegration()]);
setRunRefusal(refusalFor);
