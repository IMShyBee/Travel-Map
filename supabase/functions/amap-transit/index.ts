import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { checkResponse, queryTransit, validRequest } from './transit.js';

const headers = {
  'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Cache-Control': 'no-store'
};
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, {headers});
  if (req.method !== 'POST') return reply({error:'method'},405);
  const jwt = req.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if (!jwt) return reply({error:'auth'},401);
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    {auth:{persistSession:false, autoRefreshToken:false}});
  const {data:{user},error} = await admin.auth.getUser(jwt);
  if (error || !user || user.is_anonymous) return reply({error:'auth'},401);
  const key = Deno.env.get('AMAP_WEB_KEY')?.trim();
  if (!key) return reply({error:'key'});
  const body = await req.json().catch(() => null);
  if (!validRequest(body)) return reply({error:'region'});
  const budget = await admin.rpc('reserve_transit_calls');
  if (budget.error) return reply({error:'setup'});
  if (!budget.data) return reply({error:'limit'});
  const signal = AbortSignal.timeout(12000);
  try {
    const result = await queryTransit(body, async (path: string, params: Record<string,string>) => {
      const url = new URL(`https://restapi.amap.com/v3/${path}`);
      url.search = new URLSearchParams({...params,key}).toString();
      const response = await fetch(url,{signal,redirect:'error'});
      if (!response.ok) throw Error(response.status === 429 ? 'limit' : 'provider');
      return checkResponse(await response.json());
    });
    return reply(result);
  } catch (e) {
    const known = ['key','limit','region','unsupported'];
    return reply({error:e instanceof Error && known.includes(e.message) ? e.message : 'provider'});
  }
});
