import { createFileRoute } from '@tanstack/react-router';
import { LandingPage } from '@/components/mod-center/landing';

export const Route = createFileRoute('/')({
  head: () => ({ meta: [
    { title: 'MOD CENTER — Moderação de lives em uma só central' },
    { name: 'description', content: 'Organize canais, acompanhe transmissões e module chats da Twitch e do YouTube em um workspace privado.' },
    { property: 'og:title', content: 'MOD CENTER — Sua comunidade no centro' },
    { property: 'og:description', content: 'Central profissional e privada para moderação de transmissões ao vivo.' },
    { property: 'og:type', content: 'website' },
    { name: 'twitter:card', content: 'summary_large_image' },
  ] }),
  component: LandingPage,
});
