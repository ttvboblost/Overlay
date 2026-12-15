import { createFileRoute } from '@tanstack/react-router';
import { useSuspenseQuery } from '@tanstack/react-query';
import { Shell } from '@/components/mod-center/shell';
import { ChannelsPage } from '@/components/mod-center/channels';
import { AccessError } from '@/components/mod-center/access-error';
import { channelsOptions } from '@/lib/mod-center/channels.queries';

export const Route = createFileRoute('/_authenticated/canais')({
  loader: ({ context }) => context.queryClient.ensureQueryData(channelsOptions),
  head: () => ({ meta: [
    { title: 'Meus Canais | MOD CENTER' },
    { name: 'description', content: 'Organize canais Twitch e YouTube, favoritos, ordem e transmissões recentes.' },
    { property: 'og:title', content: 'Meus Canais | MOD CENTER' },
    { property: 'og:description', content: 'Sua lista privada de canais e transmissões ao vivo.' },
    { property: 'og:type', content: 'website' },
    { name: 'twitter:card', content: 'summary_large_image' },
  ] }),
  component: Page,
  errorComponent: AccessError,
});

function Page() {
  useSuspenseQuery(channelsOptions);
  return <Shell title="Canais"><ChannelsPage /></Shell>;
}
