import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useRouter } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import type { User } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { lovable } from '@/integrations/lovable';
import { Button } from '@/components/ui/button';
import { GoogleMark } from './brand';
import { toast } from 'sonner';
const AuthContext=createContext<{user:User|null;loading:boolean}>({user:null,loading:true});
export function AuthProvider({children}:{children:ReactNode}){
 const [user,setUser]=useState<User|null>(null);const [loading,setLoading]=useState(true);const router=useRouter();const queryClient=useQueryClient();
 useEffect(()=>{
  let mounted=true;
  const {data:{subscription}}=supabase.auth.onAuthStateChange((event,session)=>{
   if(event!=='SIGNED_IN'&&event!=='SIGNED_OUT'&&event!=='USER_UPDATED')return;
   if(event==='SIGNED_OUT'){setUser(null);queryClient.clear();router.invalidate();return;}
   // Never perform awaited auth calls inside the auth callback (SDK lock).
   queueMicrotask(()=>{supabase.auth.getUser().then(({data})=>{if(mounted){setUser(data.user);setLoading(false);router.invalidate();queryClient.invalidateQueries();}});});
   void session;
  });
  supabase.auth.getUser().then(({data})=>{if(mounted){setUser(data.user);setLoading(false);}});
  return()=>{mounted=false;subscription.unsubscribe();};
 },[router,queryClient]);
 useEffect(()=>{
  if(loading||!user)return;
  const raw=sessionStorage.getItem('mod-center-studio-return');
  if(!raw)return;
  sessionStorage.removeItem('mod-center-studio-return');
  let pending:{target:string;createdAt:number}|null=null;
  try{pending=JSON.parse(raw) as {target:string;createdAt:number};}catch{return;}
  if(!pending||Date.now()-pending.createdAt>15*60_000||!pending.target.startsWith('/conexoes?')||!(pending.target.includes('studioConnect=1')||pending.target.includes('studioPlatforms=1')))return;
  if(window.location.pathname+window.location.search!==pending.target)window.location.replace(pending.target);
 },[loading,user]);
 return <AuthContext.Provider value={{user,loading}}>{children}</AuthContext.Provider>;
}
export const useIdentity=()=>useContext(AuthContext);
export function GoogleLogin({className=''}:{className?:string}){
 const [pending,setPending]=useState(false);
 async function login(){setPending(true);try{const result=await lovable.auth.signInWithOAuth('google',{redirect_uri:window.location.origin,extraParams:{prompt:'select_account'}});if(result.error)toast.error('Não foi possível entrar com o Google. Tente novamente.');}catch{toast.error('Falha ao iniciar o login Google.');}finally{setPending(false);}}
 return <Button variant="google" className={className} disabled={pending} onClick={login}><GoogleMark/>{pending?'Conectando…':'Entrar com Google'}</Button>;
}
