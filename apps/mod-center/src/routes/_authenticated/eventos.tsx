import { createFileRoute } from '@tanstack/react-router';
import { useSuspenseQuery } from '@tanstack/react-query';
import { workspaceOptions } from '@/lib/mod-center/queries';
import { Shell } from '@/components/mod-center/shell';
import { EventsPage } from '@/components/mod-center/pages';
import { AccessError } from '@/components/mod-center/access-error';
export const Route=createFileRoute('/_authenticated/eventos')({loader:({context})=>context.queryClient.ensureQueryData(workspaceOptions),head:()=>({meta:[{title:'Eventos | MOD CENTER'},{name:'description',content:'Eventos da central privada de moderação MOD CENTER.'},{property:'og:title',content:'Eventos | MOD CENTER'},{property:'og:description',content:'Gerenciamento seguro de transmissões no MOD CENTER.'},{property:'og:type',content:'website'},{name:'twitter:card',content:'summary_large_image'}]}),component:Page,errorComponent:AccessError});
function Page(){const {data}=useSuspenseQuery(workspaceOptions);return <Shell title="Eventos"><EventsPage data={data}/></Shell>}
