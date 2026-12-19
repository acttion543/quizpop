import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const app=new URL(process.env.LOAD_APP_URL||'http://127.0.0.1:4195');
const auth=new URL(process.env.LOAD_AUTH_URL||'http://127.0.0.1:9195');
for(const u of [app,auth])if(u.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(u.hostname))throw Error('Local targets only');
const run=Date.now().toString(36),checks=[];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function check(name,pass,detail){checks.push({name,pass,...(detail===undefined?{}:{detail})});}
async function user(i){
 const host=i===-1,sub=host?'load-host':'reg-'+run+'-'+i;
 const credential=JSON.stringify({sub,email:host?'load-host@example.test':sub+'@example.test',email_verified:true,name:'Regression '+i});
 const r=await fetch(new URL('/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=fake-key',auth),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestUri:app.origin,returnSecureToken:true,postBody:new URLSearchParams({providerId:'google.com',id_token:credential}).toString()}),signal:AbortSignal.timeout(15000)});
 const d=await r.json();if(!r.ok||!d.idToken)throw Error('Auth emulator failed '+r.status);return {token:d.idToken,uid:d.localId};
}
async function call(u,data,route='/api/game'){
 const r=await fetch(new URL(route,app),{method:data?'POST':'GET',headers:{Authorization:'Bearer '+u.token,...(data?{'Content-Type':'application/json',Origin:app.origin}:{})},body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(30000)});
 const body=await r.json();return {status:r.status,ok:r.ok,body};
}
function ok(r,label){if(!r.ok)throw Error(label+' HTTP '+r.status+': '+String(r.body.error||''));return r.body;}
const questions=Array.from({length:3},(_,i)=>({text:'LOAD TEST LOCAL REGRESSION '+i,options:['A','B','C','D'],correct:0,seconds:20}));
let host,a,b,outsider;
async function read(pin,u=host,role='host'){return ok(await call(u,null,'/api/game?pin='+pin+'&role='+role),'Read');}
async function create(){return ok(await call(host,{action:'create',title:'LOAD TEST LOCAL REGRESSION '+run,questions}),'Create').pin;}
async function join(pin,u,name){return call(u,{action:'join',pin,name,avatar:'🦊'});}
async function advance(pin,current){return ok(await call(host,{action:'advance',pin,role:'host',index:current.index,phase:current.phase}),'Advance').room;}
let fatal;
try{
 console.log('Regression: local emulators and actual app API');
 [host,a,b,outsider]=await Promise.all([-1,0,1,2].map(user));
 check('host admin fixture',ok(await call(host,null,'/api/account'),'Account').admin===true);
 const pin=await create();ok(await join(pin,a,'Regression A'),'Join A');ok(await join(pin,b,'Regression B'),'Join B');
 let current=await advance(pin,await read(pin));
 const outsiderAnswer=await call(outsider,{action:'answer',pin,role:'player',index:0,choice:0});
 check('nonmember cannot answer',outsiderAnswer.status===403,{status:outsiderAnswer.status});
 const outsiderRead=await call(outsider,null,'/api/game?pin='+pin+'&role=player');
 check('nonmember cannot read room',outsiderRead.status===403,{status:outsiderRead.status});
 const invalidChoice=await call(a,{action:'answer',pin,role:'player',index:0,choice:99});
 check('out-of-range choice denied',invalidChoice.status===400,{status:invalidChoice.status});
 const invalidIndex=await call(a,{action:'answer',pin,role:'player',index:99,choice:0});
 check('invalid question index denied',invalidIndex.status===409||invalidIndex.status===400,{status:invalidIndex.status});
 const duplicate=await Promise.all([0,1].map(()=>call(a,{action:'answer',pin,role:'player',index:0,choice:0})));
 check('concurrent duplicate yields exactly one success and one conflict',JSON.stringify(duplicate.map(r=>r.status).sort())==='[200,409]',duplicate.map(r=>r.status));
 const accepted=duplicate.find(r=>r.ok)?.body;
 check('accepted answer protocol identifies the submitted choice',accepted?.ok===true&&!!(accepted.room||accepted.answer?.index===0&&accepted.answer?.choice===0));
 const waiting=await read(pin,a,'player');
 check('own saved choice visible but correctness hidden before reveal',waiting.hasAnswered===true&&waiting.myChoice===0&&waiting.myAnswer===null&&waiting.question?.correct===undefined);
 ok(await call(b,{action:'answer',pin,role:'player',index:0,choice:1}),'Answer B');
 current=await read(pin);
 check('exactly two answers after duplicate race',current.answered===2,{answered:current.answered});
 check('distribution is not double counted',JSON.stringify(current.distribution)==='[1,1,0,0]',current.distribution);
 const personal=await read(pin,a,'player');
 const score=personal.players.find(p=>p.id===a.uid)?.score;
 check('correct answer scored once',score>=500&&score<=1000&&personal.myAnswer?.points===score,{score});
 check('wrong answer has zero score',current.players.find(p=>p.id===b.uid)?.score===0);
 current=await advance(pin,current);
 const stale=await call(a,{action:'answer',pin,role:'player',index:0,choice:0});
 check('old question answer denied after advance',stale.status===409||stale.status===400,{status:stale.status});
 ok(await call(a,{action:'rename',pin,role:'player',name:'Renamed A'}),'Rename');
 const renamed=await read(pin,a,'player');
 check('rename preserves participant and score',renamed.players.find(p=>p.id===a.uid)?.name==='Renamed A'&&renamed.players.find(p=>p.id===a.uid)?.score===score);
 const duplicateName=await call(b,{action:'rename',pin,role:'player',name:'Renamed A'});
 check('duplicate nickname denied',duplicateName.status===400,{status:duplicateName.status});
 const outsiderRename=await call(outsider,{action:'rename',pin,role:'player',name:'Outsider'});
 check('nonmember cannot rename',outsiderRename.status===403,{status:outsiderRename.status});
 console.log('Regression: waiting for exact 20-second deadline');
 await sleep(Math.max(0,current.deadline-current.serverNow+100));
 const late=await call(a,{action:'answer',pin,role:'player',index:current.index,choice:0});
 check('answer after deadline rejected',late.status===400||late.status===409,{status:late.status});
 const afterLate=await read(pin);
 check('late answer did not create answer or add score',afterLate.answered===0&&afterLate.players.find(p=>p.id===a.uid)?.score===score,{answered:afterLate.answered});
 ok(await call(host,{action:'end',pin,role:'host'}),'End first room');
 console.log('Regression: filling a separate lobby to 50');
 const capPin=await create();
 const extra=await Promise.all(Array.from({length:48},(_,i)=>user(i+3)));
 const participants=[a,b,...extra];
 for(let i=0;i<participants.length;i+=5){
  const results=await Promise.all(participants.slice(i,i+5).map((u,k)=>join(capPin,u,'Reg '+String(i+k).padStart(2,'0'))));
  results.forEach(r=>ok(r,'Capacity setup join'));
 }
 check('capacity setup exactly 50 unique users',(await read(capPin)).players.length===50);
 const full=await join(capPin,outsider,'Extra');
 check('51st participant denied',full.status===400,{status:full.status});
 ok(await call(a,{action:'leave',pin:capPin}),'Leave');
 ok(await join(capPin,outsider,'Replacement'),'Replacement join');
 const replacement=await read(capPin);
 check('lobby leave frees exactly one slot without ghost participant',replacement.players.length===50&&!replacement.players.some(p=>p.id===a.uid)&&replacement.players.some(p=>p.id===outsider.uid));
 ok(await call(host,{action:'end',pin:capPin,role:'host'}),'End cap room');
}catch(e){fatal=String(e.message);check('scenario completed',false,fatal);}
const result={run,passed:checks.every(c=>c.pass),fatal:fatal||null,checks,limitation:'Local production build with emulators only; no production identities, credentials or data.'};
const out=path.join(path.dirname(fileURLToPath(import.meta.url)),'client-regression-result-'+run+'.json');
await fs.writeFile(out,JSON.stringify(result,null,2));
console.log(JSON.stringify({passed:result.passed,failed:checks.filter(c=>!c.pass),results:out}));
if(!result.passed)process.exitCode=1;
