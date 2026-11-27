import type { Locale } from '@/i18n/locales';
import type { MessageTree } from '@/i18n/messages';
import en from './messages/en.json';

// Our strings, in the `edition` namespace. The English is merged into the catalogue the
// keys are typed against; every other language has a file with the same keys.
export const cloudMessages = { edition: en };

export async function loadCloudMessages(locale: Locale): Promise<MessageTree> {
  return { edition: (await import(`./messages/${locale}.json`)).default };
}
