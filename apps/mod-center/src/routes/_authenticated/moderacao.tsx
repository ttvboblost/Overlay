import { createFileRoute } from '@tanstack/react-router';
import { useSuspenseQuery } from '@tanstack/react-query';
import { workspaceOptions } from '@/lib/mod-center/queries';
import { channelsOptions } from '@/lib/mod-center/channels.queries';
import { Shell } from '@/components/mod-center/shell';
import { ModerationPage } from '@/components/mod-center/pages';
import { ModerationWorkspace } from '@/components/mod-center/moderation-workspace';
import { AccessError } from '@/components/mod-center/access-error';

export const Route = createFileRoute('/_authenticated/moderacao')({
  validateSearch: (search: Record<string, unknown>): { channel?: string; twitch?: string; youtube?: string } => ({
    ...(typeof search['channel'] === 'string' && search['channel'] ? { channel: search['channel'] } : {}),
    ...(typeof search['twitch'] === 'string' && search['twitch'] ? { twitch: search['twitch'] } : {}),
    ...(typeof search['youtube'] === 'string' && search['youtube'] ? { youtube: search['youtube'] } : {}),
  }),
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(workspaceOptions),
      context.queryClient.ensureQueryData(channelsOptions),
    ]);
  },
  head: () => ({ meta: [
    { title: 'Moderação ao vivo | MOD CENTER' },
    { name: 'description', content: 'Transmissão e chat do mesmo canal com moderação segura no MOD CENTER.' },
    { property: 'og:title', content: 'Moderação ao vivo | MOD CENTER' },
    { property: 'og:description', content: 'Vídeo e mensagens isolados por canal na central de moderação.' },
    { property: 'og:type', content: 'website' },
    { name: 'twitter:card', content: 'summary_large_image' },
  ] }),
  component: Page,
  errorComponent: AccessError,
});

function Page() {
  const { data } = useSuspenseQuery(workspaceOptions);
  const { data: channels } = useSuspenseQuery(channelsOptions);
  const search = Route.useSearch();
  return <Shell title="Lives"><ModerationWorkspace data={data} channels={channels} selection={search} /><ModerationPage data={data} embedded /></Shell>;
}
