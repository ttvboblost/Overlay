import { createFileRoute } from '@tanstack/react-router';
import { useSuspenseQuery } from '@tanstack/react-query';
import { workspaceOptions } from '@/lib/mod-center/queries';
import { Shell } from '@/components/mod-center/shell';
import { ConnectionsPage } from '@/components/mod-center/connections';
import { AccessError } from '@/components/mod-center/access-error';
export const Route=createFileRoute('/_authenticated/conexoes')({loader:({context})=>context.queryClient.ensureQueryData(workspaceOptions),head:()=>({meta:[{title:'Conexões | MOD CENTER'},{name:'description',content:'Autorize suas contas Twitch e YouTube no MOD CENTER.'},{property:'og:title',content:'Conexões | MOD CENTER'},{property:'og:description',content:'Conexões seguras com as plataformas de transmissão.'},{property:'og:type',content:'website'},{name:'twitter:card',content:'summary_large_image'}]}),component:Page,errorComponent:AccessError});
function Page(){const {data}=useSuspenseQuery(workspaceOptions);return <Shell title="Conexões"><ConnectionsPage data={data}/></Shell>}
