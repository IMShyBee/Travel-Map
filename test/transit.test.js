import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTransit, queryTransit, validRequest } from '../supabase/functions/amap-transit/transit.js';
import { transitRequest, queryPlans, transitResults } from '../src/transit.js';
import { roadKey } from '../src/road-routes.js';
import { scheduleDay, travelTotals } from '../src/schedule.js';

const from = {id:'a',name:'起点',lng:118.78,lat:32.04};
const to = {id:'b',name:'终点',lng:118.80,lat:32.06};
const leg = {from,to};
const line = (name,a,b) => ({name,departure_stop:{name:a},arrival_stop:{name:b},via_num:'2',duration:'480'});
const payload = {status:'1',count:'1',route:{transits:[{duration:'1561',cost:'4',walking_distance:'530',segments:[
  {walking:{distance:'230',duration:'200'},bus:{buslines:[line('地铁1号线(往北)','甲站','乙站')]},entrance:{name:'1口'}},
  {walking:[],bus:{buslines:[line('公交2路','乙站','丙站')]}},
  {walking:{distance:'300'},bus:{buslines:[]}}
]}]}};

test('short trips skip the provider unless a known walking route exceeds the cutoff',()=>{
  const near = {from,to:{...to,lat:from.lat,lng:from.lng+.001}};
  assert.match(transitRequest(near,{},'',0).reason,/无公共出行/);
  assert.ok(transitRequest(near,{},'',0,{mode:'walk',distance:710}).body);
});

test('transit converts both GPS points, uses local departure, and keeps boarding and walking steps in order',async()=>{
  const {body} = transitRequest(leg,{schedule:[{id:'a',end:606}]},'2026-12-12',1);
  assert.ok(validRequest(body));
  assert.equal(validRequest({...body,from:{lng:0,lat:0}}),false);
  assert.equal(body.from.name,undefined);
  const result = await queryTransit(body,async(path,args)=>{
    if(path.includes('convert')) return {locations:'118.785,32.038;118.805,32.058'};
    if(path.includes('regeo')) return {regeocode:{addressComponent:{citycode:'025'}}};
    assert.equal(args.city,'025');
    assert.equal(args.origin,'118.785000,32.038000');
    assert.equal(args.time,'10:06');
    assert.equal(args.date,'2026-12-13');
    return payload;
  });
  const [plan] = result.plans;
  assert.deepEqual(plan.steps.map(s=>s.line || s.walk),[230,'地铁1号线(往北)','公交2路',300]);
  assert.equal(plan.steps[1].stops,3);
  assert.equal(plan.transfers,1);
  assert.equal(plan.minutes,27);
  assert.match(transitResults(result,body,0,String),/甲站（1口进） → 乙站/);
});

test('no service, malformed replies, exhausted quota and missing deployment stay distinct',async()=>{
  assert.deepEqual(parseTransit({status:'1',count:'0'}),[]);
  assert.deepEqual(parseTransit({status:'1',route:{transits:[{segments:[{walking:{distance:'700'}}]}]}}),[]);
  assert.throws(()=>parseTransit({status:'1'}),/provider/);
  assert.throws(()=>parseTransit({status:'0',infocode:'10003',count:'0'}),/limit/);
  await assert.rejects(queryPlans({functions:{invoke:async()=>({error:{context:{status:404}}})}},{}),/未部署/);
});

test('confirmed transit time is used without road geometry and moving an endpoint invalidates it',()=>{
  const roadRoutes = {[roadKey(leg)]:{mode:'transit',minutes:37}};
  assert.equal(scheduleDay([from,to],{roadRoutes}).visits[1].start,540+45+37);
  assert.equal(travelTotals({roadRoutes},[leg]).minutes,37);
  assert.notEqual(travelTotals({roadRoutes},[{from,to:{...to,lat:32.07}}]).minutes,37);
});
