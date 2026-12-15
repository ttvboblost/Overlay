import { createFileRoute } from '@tanstack/react-router';
export const Route=createFileRoute('/api/public/oauth/twitch/return')({server:{handlers:{GET:({request})=>{
 const params=new URL(request.url).searchParams;const success=params.get('success')==='true';const result={type:success?'modOAuthComplete':'modOAuthFailed',connectorId:'twitch',code:success?params.get('code'):null};const json=JSON.stringify(result).replace(/</g,'\\u003c');
 return new Response(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Conexão Twitch | MOD CENTER</title></head><body><p>${success?'Concluindo autorização…':'A autorização não foi concluída. Volte ao MOD CENTER e tente novamente.'}</p><script>if(window.opener){window.opener.postMessage(${json},window.location.origin);window.close();}</script></body></html>`,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
}}}});
