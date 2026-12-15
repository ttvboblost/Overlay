import { queryOptions } from '@tanstack/react-query';
import { getWorkspace } from './workspace.functions';
export const workspaceOptions = queryOptions({queryKey:['mod-workspace'],queryFn:()=>getWorkspace(),staleTime:15000,retry:false});
export type Workspace = Awaited<ReturnType<typeof getWorkspace>>;
