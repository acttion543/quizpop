import fs from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const app = new URL(process.env.LOAD_APP_URL || 'http://127.0.0.1:4195');
const auth = new URL(process.env.LOAD_AUTH_URL || 'http://127.0.0.1:9195');
const project = process.env.LOAD_PROJECT_ID || 'demo-quizpop-load';
const count = Number(process.env.LOAD_PLAYERS || 50);
const rounds = Number(process.env.LOAD_QUESTIONS || 3);
const joinConcurrency = Number(process.env.LOAD_JOIN_CONCURRENCY || count);
const answerConcurrency = Number(process.env.LOAD_ANSWER_CONCURRENCY || count);
const answerSpacingMs = Number(process.env.LOAD_ANSWER_SPACING_MS || 0);
const joinRecoveryRounds = Number(process.env.LOAD_JOIN_RECOVERY || 0);
const deadlineRound = process.env.LOAD_DEADLINE_ROUND !== '0';
const requestTimeout = Number(process.env.LOAD_TIMEOUT_MS || 30000);
const output = process.env.LOAD_OUTPUT_DIR || path.dirname(fileURLToPath(import.meta.url));
for (const target of [app, auth]) {
  if (target.protocol !== 'http:' || !['127.0.0.1','localhost','[::1]'].includes(target.hostname)) throw Error('Only local emulator targets are allowed');
}
if (!project.startsWith('demo-') || count < 1 || count > 50 || rounds < 1 || rounds > 10) throw Error('Unsafe or invalid load-test parameters');
const run = Date.now().toString(36);
const requests = [], checks = [], streamStates = [];
const result = { run, project, target: app.origin, players: count, answeredRounds: rounds, joinConcurrency, answerConcurrency, answerSpacingMs, joinRecoveryRounds, deadlineRound, startedAt: new Date().toISOString(), requests: {}, rounds: [], checks, streams: {}, limitation: 'Local Next production build and Firebase emulators; no Google accounts, production data, cloud quota, Vercel latency or browser rendering are tested.' };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (name, passed, detail) => { checks.push({name,passed,...(detail === undefined ? {} : {detail})}); };
async function waitFor(predicate, timeout = 15000, label = 'condition') {
  const until = performance.now() + timeout;
  while (!predicate()) {
    if (performance.now() >= until) throw Error('Timed out waiting for ' + label);
    await sleep(20);
  }
}
async function limited(items, concurrency, fn) {
  const results=new Array(items.length);let cursor=0;
  await Promise.all(Array.from({length:Math.min(concurrency,items.length)},async()=>{while(cursor<items.length){const i=cursor++;results[i]=await fn(items[i],i);}}));
  return results;
}
async function identity(index) {
  const host = index === -1;
  const sub = host ? 'load-host' : 'load-' + run + '-' + index;
  const email = host ? 'load-host@example.test' : sub + '@example.test';
  const credential = JSON.stringify({sub,email,email_verified:true,name:host?'Load Host':'Player '+String(index+1).padStart(3,'0')});
  const response = await fetch(new URL('/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=fake-key',auth), {
    method:'POST', headers:{'Content-Type':'application/json'}, signal:AbortSignal.timeout(15000),
    body:JSON.stringify({requestUri:app.origin,postBody:new URLSearchParams({providerId:'google.com',id_token:credential}).toString(),returnSecureToken:true}),
  });
  const data = await response.json();
  if (!response.ok || !data.idToken) throw Error('Auth emulator identity failed: ' + response.status + ' ' + (data.error?.message || ''));
  return {index,token:data.idToken,uid:data.localId};
}
async function request(user, data, stage, route='/api/game', timeoutMs=requestTimeout) {
  const begin = performance.now();
  try {
    const response = await fetch(new URL(route,app), {
      method:data?'POST':'GET', headers:{Authorization:'Bearer '+user.token,...(data?{'Content-Type':'application/json',Origin:app.origin}:{})},
      body:data?JSON.stringify(data):undefined, signal:AbortSignal.timeout(timeoutMs),
    });
    const body = await response.json();
    const endedAtMs=performance.now();
    const record = {stage,status:response.status,ms:endedAtMs-begin,startedAtMs:begin,endedAtMs,ok:response.ok};
    if (!response.ok) record.error = String(body.error||'HTTP failure').slice(0,180);
    requests.push(record);
    return {...record,body};
  } catch (error) {
    const endedAtMs=performance.now();
    const record = {stage,status:0,ms:endedAtMs-begin,startedAtMs:begin,endedAtMs,ok:false,error:error.name==='TimeoutError'?'request timeout':String(error.message).slice(0,180)};
    requests.push(record);
    return {...record,body:{}};
  }
}
function requireOk(response,label) { if(!response.ok) throw Error(label+': HTTP '+response.status+' '+(response.error||'')); return response.body; }
function stats(values) {
  const sorted = values.toSorted((a,b)=>a-b);
  const percentile = p => sorted.length?Math.round(sorted[Math.min(sorted.length-1,Math.ceil(sorted.length*p)-1)]*100)/100:null;
  return {n:sorted.length,minMs:sorted.length?Math.round(sorted[0]*100)/100:null,p50Ms:percentile(.5),p95Ms:percentile(.95),p99Ms:percentile(.99),maxMs:sorted.length?Math.round(sorted.at(-1)*100)/100:null};
}
function openStream(user,pin,role) {
  const controller = new AbortController();
  const state = {player:user.index,role,events:0,bytes:0,connected:false,closed:false,errors:[],privacyLeaks:0,revisionRegressions:0,latest:null,questionAt:{},revealAt:{},points:{},revealServerNow:{}};
  streamStates.push(state);
  const promise = (async()=>{
    const timer = setTimeout(()=>controller.abort(),20000);
    try {
      const response = await fetch(new URL('/api/game/events?pin='+pin+'&role='+role,app), {headers:{Authorization:'Bearer '+user.token},signal:controller.signal});
      clearTimeout(timer);
      if(!response.ok || !response.body) throw Error('SSE HTTP '+response.status);
      const reader = response.body.getReader(), decoder = new TextDecoder();
      let buffer = '';
      while(true) {
        const {value,done} = await reader.read();
        if(done) break;
        state.bytes += value.length;
        buffer += decoder.decode(value,{stream:true});
        let boundary;
        while((boundary=buffer.indexOf('\n\n'))>=0) {
          const frame=buffer.slice(0,boundary);buffer=buffer.slice(boundary+2);
          const line=frame.split('\n').find(v=>v.startsWith('data: '));
          if(!line) continue;
          const event=JSON.parse(line.slice(6));
          if(event.type==='error') throw Error(String(event.message));
          if(event.type!=='room') continue;
          const room=event.room, now=performance.now();
          state.connected=true;state.events++;
          if(state.latest && room.revision<state.latest.revision) state.revisionRegressions++;
          if(room.phase==='question') {
            state.questionAt[room.index]??=now;
            if(room.question?.correct!==undefined || room.myAnswer!==null || room.distribution.some(v=>v!==0))state.privacyLeaks++;
          }
          if(room.phase==='reveal') {
            state.revealAt[room.index]??=now;
            state.revealServerNow[room.index]??=room.serverNow;
            if(room.myAnswer) state.points[room.index]={points:room.myAnswer.points,correct:room.myAnswer.correct,choice:room.myAnswer.choice};
          }
          state.latest=room;
        }
      }
    } catch(error) { if(!controller.signal.aborted)state.errors.push(String(error.message).slice(0,180)); }
    finally { clearTimeout(timer);state.closed=true; }
  })();
  return {state,promise,abort:()=>controller.abort()};
}
let streams=[];
async function main() {
  console.log('Creating '+count+' local Google-emulator identities.');
  const [host,...players]=await Promise.all([identity(-1),...Array.from({length:count},(_,i)=>identity(i))]);
  const account=requireOk(await request(host,null,'host_account','/api/account'),'Local host admin check');
  check('local host has administrator role',account.admin===true);
  if(!account.admin)throw Error('Local host is not configured as admin');
  const questions=Array.from({length:rounds+(deadlineRound?1:0)},(_,i)=>({text:'LOAD TEST LOCAL question '+(i+1),options:['A','B','C','D'],correct:0,seconds:20}));
  const created=requireOk(await request(host,{action:'create',title:'LOAD TEST LOCAL '+run,questions},'create'),'Create');
  const pin=created.pin;
  const joins=await limited(players,joinConcurrency,p=>request(p,{action:'join',pin,name:'Player '+String(p.index+1).padStart(3,'0'),avatar:'🦊'},'join_initial'));
  let failed=joins.flatMap((r,i)=>r.ok?[]:[players[i]]);
  result.joinInitialFailed=failed.length;
  result.phase='join_setup';
  for(let attempt=0;failed.length&&attempt<joinRecoveryRounds;attempt++) {
    const remaining=[];
    for(let offset=0;offset<failed.length;offset+=5) {
      const batch=failed.slice(offset,offset+5);
      const outcomes=await Promise.all(batch.map(p=>request(p,{action:'join',pin,name:'Player '+String(p.index+1).padStart(3,'0'),avatar:'🦊'},'join_recovery')));
      outcomes.forEach((r,i)=>{if(!r.ok)remaining.push(batch[i]);});
    }
    failed=remaining;
  }
  check('all first-attempt joins succeeded',result.joinInitialFailed===0,{initialFailures:result.joinInitialFailed});
  check('all players joined after bounded recovery',failed.length===0,{initialFailures:result.joinInitialFailed,unrecovered:failed.length});
  if(failed.length)throw Error('Cannot establish full '+count+'-player room');
  const lobby=requireOk(await request(host,null,'lobby_read','/api/game?pin='+pin+'&role=host'),'Lobby read');
  check('room player count matches',lobby.players.length===count,lobby.players.length);
  const overflow=await request(host,{action:'join',pin,name:'Overflow User',avatar:'🦊'},'join_overflow_expected_rejection');
  check('51st player is rejected by the room limit',overflow.status===400,{status:overflow.status});
  streams=[openStream(host,pin,'host'),...players.map(p=>openStream(p,pin,'player'))];
  await waitFor(()=>streams.every(s=>s.state.connected || s.state.closed),25000,'all SSE connections');
  check('all player and host live streams connected',streams.every(s=>s.state.connected),{connected:streams.filter(s=>s.state.connected).length,total:streams.length});
  if(!streams.every(s=>s.state.connected))throw Error('SSE setup failed before burst; invalid load baseline');
  let current=requireOk(await request(host,{action:'advance',pin,role:'host',index:0,phase:'lobby'},'start'),'Start').room;
  result.phase='answer_bursts';
  for(let index=0;index<rounds;index++) {
    await waitFor(()=>streams.every(s=>s.state.questionAt[index]!==undefined || s.state.closed),10000,'question '+index);
    const begin=performance.now();
    let sampling=true;
    const sampler=(async()=>{while(sampling){const tick=performance.now();await request(host,null,'responsiveness_'+index,'/api/game?status=1',2500);if(sampling)await sleep(Math.max(0,250-(performance.now()-tick)));}})();
    console.log('Question '+(index+1)+': '+count+' answers, concurrency '+answerConcurrency+'.');
    const answers=await limited(players,answerConcurrency,async(p,i)=>{if(answerSpacingMs)await sleep(i*answerSpacingMs);return request(p,{action:'answer',pin,role:'player',index,choice:p.index%4},'answer_'+index);});
    const end=performance.now();
    sampling=false;
    await sampler;
    // Allow timeout reveals to arrive when a failed answer prevented an early reveal.
    await waitFor(()=>streams.every(s=>s.state.revealAt[index]!==undefined || s.state.closed),25000,'reveal '+index);
    const successful=answers.filter(r=>r.ok).length;
    const revealDelays=streams.filter(s=>s.state.revealAt[index]!==undefined).map(s=>s.state.revealAt[index]-begin);
    const roomAck=answers.filter(r=>r.ok&&r.body.room?.phase==='reveal'&&r.body.room?.answered===count).sort((a,b)=>b.body.room.revision-a.body.room.revision)[0];
    const finalAck=roomAck||(answers.every(r=>r.ok)?answers.toSorted((a,b)=>b.endedAtMs-a.endedAtMs)[0]:null);
    const afterLastResponse=finalAck?streams.filter(s=>s.state.revealAt[index]!==undefined).map(s=>s.state.revealAt[index]-finalAck.endedAtMs):[];
    const launchTimes=answers.map(r=>r.startedAtMs);
    const launchSpreadMs=Math.max(...launchTimes)-Math.min(...launchTimes);
    current=requireOk(await request(host,null,'round_read','/api/game?pin='+pin+'&role=host'),'Round read');
    result.rounds.push({index,concurrent:answerConcurrency,players:count,successful,failed:count-successful,acknowledgementsOver10Seconds:answers.filter(r=>r.ok&&r.ms>10000).length,launchSpreadMs:Math.round(launchSpreadMs*100)/100,totalBurstMs:Math.round(end-begin),answerLatency:stats(answers.map(r=>r.ms)),revealFromBurst:stats(revealDelays),revealRelativeToFinalAnswerAck:stats(afterLastResponse),finalAnswered:current.answered});
    check('question '+index+' all first-attempt answers committed',successful===count,{successful,failed:count-successful});
    check('question '+index+' every answer ACK arrives before the 10s UI timeout',answers.every(r=>r.ok&&r.ms<10000),{slowOrFailed:answers.filter(r=>!r.ok||r.ms>=10000).length});
    check('question '+index+' answer acknowledgements identify the submitted choice',answers.every((r,i)=>!r.ok||(r.body.ok===true&&(r.body.room||r.body.answer?.index===index&&r.body.answer?.choice===i%4))));
    check('question '+index+' counts match successful writes',current.answered===successful,{answered:current.answered,successful});
    check('question '+index+' distribution sums correctly',current.distribution.reduce((a,b)=>a+b,0)===current.answered);
    for(const s of streams.filter(s=>s.state.role==='player')) {
      const own=s.state.points[index];
      if(answers[s.state.player].ok)check('q'+index+' player'+s.state.player+' answer correctness',!!own && own.choice===s.state.player%4 && own.correct===(s.state.player%4===0) && (own.correct?own.points>=500&&own.points<=1000:own.points===0));
    }
    current=requireOk(await request(host,{action:'advance',pin,role:'host',index:current.index,phase:current.phase},'advance'),'Advance').room;
  }
  if(deadlineRound) {
    result.phase='deadline_round';
    const index=rounds;
    console.log('Deadline-only question: waiting 20 seconds with no answers.');
    await waitFor(()=>streams.every(s=>s.state.revealAt[index]!==undefined || s.state.closed),26000,'deadline reveal');
    const lateness=streams.filter(s=>s.state.revealAt[index]!==undefined).map(s=>s.state.revealServerNow[index]-current.deadline);
    check('deadline reveal reached every connected stream',lateness.length===streams.length);
    check('deadline reveals are never early',lateness.every(v=>v>=0),stats(lateness));
    result.deadlineRevealLateness=stats(lateness);
    current=requireOk(await request(host,null,'deadline_read','/api/game?pin='+pin+'&role=host'),'Deadline read');
    current=requireOk(await request(host,{action:'advance',pin,role:'host',index:current.index,phase:current.phase},'finish'),'Finish').room;
  }
  await waitFor(()=>streams.every(s=>s.state.latest?.phase==='finished'||s.state.closed),10000,'finished snapshots');
  check('finished game reaches all streams',streams.every(s=>s.state.latest?.phase==='finished'));
  check('no premature correctness exposure',streamStates.every(s=>s.privacyLeaks===0));
  check('no revision regressions',streamStates.every(s=>s.revisionRegressions===0));
  check('no live stream errors',streamStates.every(s=>s.errors.length===0));
  for(const player of current.players) {
    const state=streamStates.find(s=>s.role==='player'&&players[s.player]?.uid===player.id);
    const expected=Object.values(state?.points||{}).reduce((sum,a)=>sum+a.points,0);
    check('player score equals observed round points',player.score===expected);
  }
}
try { await main(); } catch(error) { result.failureStage=result.phase||'auth_setup';result.fatal=String(error.message).slice(0,300);check('scenario completed',false,result.fatal); }
finally {
  streams.forEach(s=>s.abort());
  await Promise.allSettled(streams.map(s=>s.promise));
  for(const stage of [...new Set(requests.map(r=>r.stage))]) {
    const records=requests.filter(r=>r.stage===stage);
    result.requests[stage]={...stats(records.map(r=>r.ms)),success:records.filter(r=>r.ok).length,failed:records.filter(r=>!r.ok).length,responsesOver10Seconds:records.filter(r=>r.ms>10000).length,successfulAcksOver10Seconds:records.filter(r=>r.ok&&r.ms>10000).length,statuses:records.reduce((a,r)=>(a[r.status]=(a[r.status]||0)+1,a),{}),errors:[...new Set(records.filter(r=>r.error).map(r=>r.error))]};
  }
  result.metricsNotes={sseRevealTiming:'Relative to the final successful answer ACK (compact ACK uses the last completed successful request), not an exact Firestore commit timestamp. Negative means SSE arrived before ACK.',responsiveness:'GET status every 250ms with one request in flight and a 2500ms timeout.',emulatorCaution:'Firestore emulator locks may last up to 30s and do not reproduce production concurrency limits.'};
  result.streams={total:streamStates.length,connected:streamStates.filter(s=>s.connected).length,events:streamStates.reduce((n,s)=>n+s.events,0),receivedBytes:streamStates.reduce((n,s)=>n+s.bytes,0),closed:streamStates.filter(s=>s.closed).length,errors:streamStates.flatMap(s=>s.errors),privacyLeaks:streamStates.reduce((n,s)=>n+s.privacyLeaks,0),revisionRegressions:streamStates.reduce((n,s)=>n+s.revisionRegressions,0)};
  result.finishedAt=new Date().toISOString();
  result.passed=checks.every(c=>c.passed);
  const jsonFile=path.join(output,'client-result-'+run+'.json');
  const mdFile=path.join(output,'client-result-'+run+'.md');
  await fs.mkdir(output,{recursive:true});
  await fs.writeFile(jsonFile,JSON.stringify(result,null,2));
  const md=['# QuizPop local concurrency test','', 'Players: '+count+'; room answer bursts: '+rounds+'; overall: '+(result.passed?'PASS':'FAIL'),'', '| Stage | Requests | Success | Failed | p50 ms | p95 ms | max ms |','|---|---:|---:|---:|---:|---:|---:|',...Object.entries(result.requests).map(([name,s])=>'| '+[name,s.n,s.success,s.failed,s.p50Ms,s.p95Ms,s.maxMs].join(' | ')+' |'),'', 'SSE: '+result.streams.connected+'/'+result.streams.total+' connected; '+result.streams.events+' events; '+result.streams.errors.length+' errors.','', 'Failed checks: '+checks.filter(c=>!c.passed).length,...checks.filter(c=>!c.passed).map(c=>'- '+c.name+(c.detail?' — '+JSON.stringify(c.detail):'')),'',result.limitation];
  await fs.writeFile(mdFile,md.join('\n'));
  console.log(JSON.stringify({passed:result.passed,players:count,failedChecks:checks.filter(c=>!c.passed).length,fatal:result.fatal||null,results:jsonFile,report:mdFile}));
  if(!result.passed)process.exitCode=1;
}
