import { createFileRoute } from '@tanstack/react-router';
import { useSuspenseQuery } from '@tanstack/react-query';
import { Shell } from '@/components/mod-center/shell';
import { Dashboard } from '@/components/mod-center/dashboard';
import { AccessError } from '@/components/mod-center/access-error';
import { workspaceOptions } from '@/lib/mod-center/queries';

export const Route = createFileRoute('/_authenticated/dashboard')({
  loader: ({ context }) => context.queryClient.ensureQueryData(workspaceOptions),
  head: () => ({ meta: [
    { title: 'Dashboard | MOD CENTER' },
    { name: 'description', content: 'Controle privado das conexões, chats e eventos das suas transmissões no MOD CENTER.' },
    { property: 'og:title', content: 'Dashboard | MOD CENTER' },
    { property: 'og:description', content: 'Central privada de moderação para Twitch e YouTube.' },
    { property: 'og:type', content: 'website' },
    { name: 'twitter:card', content: 'summary_large_image' },
  ] }),
  component: Page,
  errorComponent: AccessError,
});

function Page() {
  const { data } = useSuspenseQuery(workspaceOptions);
  return <Shell title="Dashboard"><Dashboard data={data} /></Shell>;
}
