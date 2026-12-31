import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import {runVoiceSession} from '../backend/lib/voice.js';
import {parseExtraction,speechCode,languageFor,languageQuestion,END} from '../backend/lib/conversation.js';
import {rawPcm,createSarvam} from '../backend/lib/sarvam.js';
import {readConfig} from '../backend/lib/config.js';
import {placeStreamCall} from '../backend/lib/exotel.js';
import {createCallService} from '../backend/lib/calls.js';

function session(replies,language='English'){
 const socket=new EventEmitter(),sent=[];let ears,result;socket.readyState=1;
 socket.send=data=>sent.push(JSON.parse(data));socket.close=()=>{socket.readyState=3;socket.emit('close');};
 const sarvam={speak:async()=>Buffer.alloc(3300),think:async()=>replies.shift(),listen:(_rate,handlers)=>{ears=handlers;return {send(){},close(){}};}};
 runVoiceSession(socket,{sarvam,details:{students:'Asha',parent:'Ravi',language},onEnd:r=>{result=r;},log:()=>{}});
 const emit=event=>socket.emit('message',JSON.stringify(event));
 const played=()=>emit({event:'mark',mark:sent.filter(e=>e.event==='mark').at(-1).mark});
 emit({event:'start',stream_sid:'s',start:{media_format:{sample_rate:'8000'}}});
 return {sent,emit,played,hear:text=>ears.onFinal(text),partial:text=>ears.onPartial(text),result:()=>result};
}
test('the agent greets by student name, replies, and hangs up after its goodbye has played',async()=>{
 const call=session([`Thank you, goodbye. ${END}`]);await wait(5);
 const audio=call.sent.filter(e=>e.event==='media').map(e=>Buffer.from(e.media.payload,'base64'));
 assert.ok(audio.length&&audio.every(a=>a.length%320===0));
 call.partial('hello?');assert.ok(!call.sent.some(e=>e.event==='clear'),'The greeting is not interrupted');
 call.played();call.hear('Yes, I am. No complaints.');await wait(5);
 assert.ok(!call.sent.some(e=>e.event==='stop'));call.played();
 assert.ok(call.sent.some(e=>e.event==='stop'));
 assert.equal(call.result().answered,true);assert.equal(call.result().parentSpoke,true);
 assert.match(call.result().transcript,/your child's name\?\nParent: Yes, I am\. No complaints\.\nAgent: Thank you, goodbye\./);
 assert.doesNotMatch(call.result().transcript,/END/);
});
test('the parent can talk over a later reply',async()=>{
 const call=session(['How is the teaching?']);await wait(5);call.played();call.hear('Yes.');await wait(5);
 call.partial('Actually the bus');assert.ok(call.sent.some(e=>e.event==='clear'));call.emit({event:'stop'});
});
test('a question never ends the call, and a finished call closes with a thank-you',async()=>{
 const call=session([`Anything else? ${END}`,END]);await wait(5);call.played();
 call.hear('No.');await wait(5);call.played();assert.ok(!call.sent.some(e=>e.event==='stop'));
 call.hear('Nothing.');await wait(5);assert.ok(!call.sent.some(e=>e.event==='stop'),'waits for the thank-you to play');
 call.played();assert.ok(call.sent.some(e=>e.event==='stop'));
 assert.match(call.result().transcript,/Agent: Thank you for speaking with us\. Have a good day\.$/);
});
test('call results are validated, WAV headers removed, and Exotel receives the stream address',async()=>{
 const r=parseExtraction('```json\n{"summary":"ok","sentiment":"great","rating":9,"answers":[{"question":"Bus","answer":"late"},{}],"do_not_call":true}\n```');
 assert.deepEqual([r.summary,r.sentiment,r.rating,r.items.length,r.doNotCall],['ok',null,null,1,true]);
 assert.equal(parseExtraction('not json').summary,null);
 const wav=Buffer.alloc(48);wav.write('RIFF',0);wav.write('WAVE',8);wav.write('data',36);wav.writeUInt32LE(4,40);assert.equal(rawPcm(wav).length,4);
 let form;
 const config={sid:'x',apiKey:'k',apiToken:'t',subdomain:'api.exotel.com',callerId:'0404',timeLimit:300};
 await placeStreamCall(config,{to:'9876543210',streamUrl:'wss://example.test/voice?token=a'},async(_url,init)=>{form=new URLSearchParams(init.body);return new Response(JSON.stringify({Call:{Sid:'c1'}}));});
 assert.equal(form.get('From'),'+919876543210');assert.equal(form.get('StreamType'),'bidirectional');assert.equal(form.get('StreamUrl'),'wss://example.test/voice?token=a');assert.equal(form.get('Url'),null);
});

function fakeDb(writes){
 const contact={id:'p1',name:'Ravi',phone:'+919876543210',calling_campaigns:{section_id:'s1'},calling_upload_rows:[{student_id:'S1',student_name:'Asha',details:{attendance:'40'}}]};
 return {from(table){let op='select';const chain={select:()=>chain,eq:()=>chain,is:()=>chain,in:()=>chain,order:()=>chain,limit:()=>chain,
   insert(row){op='insert';writes.push([table,row]);return chain;},update(row){op='update';writes.push([table,row]);return chain;},
   single:async()=>({data:{id:'a1'}}),maybeSingle:async()=>({data:table==='calling_contacts'?contact:null}),
   then(resolve){resolve({data:op!=='select'?null:table==='students'?[{student_id:'S1',attendance:88}]:[]});}};return chain;},rpc:async()=>({data:null})};
}
async function service(callStatus){
 const writes=[];let streamUrl;
 const calls=createCallService(fakeDb(writes),{sarvamKey:'k',exotel:{sid:'x',apiKey:'k',apiToken:'t',subdomain:'api.exotel.com',callerId:'0404',timeLimit:300},port:4000},{
  sarvam:{speak:async()=>Buffer.alloc(320),think:async()=>'ok',listen:()=>({send(){},close(){}})},address:async()=>'https://example.test',
  place:async(_config,options)=>{streamUrl=options.streamUrl;return {sid:'sid1'};},status:async()=>({sid:'sid1',status:callStatus,final:true}),pollMs:5,log:()=>{}});
 await calls.start('p1');
 return {calls,writes,token:new URL(streamUrl).pathname.split('/')[2]};
}
test('a voice stream is matched even when Exotel drops the address token, and strangers are rejected',async()=>{
 for(const how of ['path','call id']){
  const {calls,token}=await service('in-progress');assert.match(token,/^[a-f0-9]{48}$/);
  const socket=new EventEmitter(),sent=[];let closed;socket.readyState=1;socket.send=d=>sent.push(JSON.parse(d));socket.close=code=>{closed=code;};
  calls.connect(socket,how==='path'?token:'');
  socket.emit('message',JSON.stringify({event:'start',stream_sid:'s',start:{call_sid:'sid1',media_format:{sample_rate:'8000'}}}));
  await wait(5);assert.ok(sent.some(e=>e.event==='media'),how);assert.equal(closed,undefined);
  socket.emit('message',JSON.stringify({event:'stop'}));calls.stop();
 }
 const {calls}=await service('in-progress');
 const stranger=new EventEmitter();let closed;stranger.close=code=>{closed=code;};
 calls.connect(stranger,'');stranger.emit('message',JSON.stringify({event:'start',start:{call_sid:'other'}}));
 assert.equal(closed,1008);calls.stop();
});
test('a finished call that never streamed is marked failed instead of staying on calling',async()=>{
 const {calls,writes}=await service('completed');await wait(60);calls.stop();
 assert.ok(writes.some(([table,row])=>table==='calling_contacts'&&row.call_status==='failed'&&/voice stream never reached/.test(row.last_error)));
});

test('the agent gets current attendance, keeps it private until names match, and speaks the reply language',async()=>{
 let seen;const spoken=[];
 const calls=createCallService(fakeDb([]),{sarvamKey:'k',exotel:{sid:'x',apiKey:'k',apiToken:'t',subdomain:'api.exotel.com',callerId:'0404',timeLimit:300},port:4000},{
  sarvam:{speak:async(text,code)=>{spoken.push([text,code]);return Buffer.alloc(320);},think:async messages=>{seen=messages;return 'మీ పేరు చెప్పండి';},listen:(_r,h)=>({send(){h.onFinal('Ravi');},close(){}})},
  address:async()=>'https://example.test',place:async(_c,options)=>{seen=options.streamUrl;return {sid:'sid1'};},status:async()=>({status:'in-progress',final:false}),pollMs:1000,log:()=>{}});
 await calls.start('p1','Telugu');
 const socket=new EventEmitter();socket.readyState=1;socket.send=()=>{};socket.close=()=>{};
 calls.connect(socket,new URL(seen).pathname.split('/')[2]);
 socket.emit('message',JSON.stringify({event:'start',stream_sid:'s',start:{}}));await wait(5);
 socket.emit('message',JSON.stringify({event:'media',media:{payload:''}}));await wait(5);
 assert.match(seen[0].content,/Asha: attendance 88%/);assert.match(seen[0].content,/only after both names have matched/);
 assert.equal(spoken[0][1],'te-IN');assert.doesNotMatch(spoken[0][0],/Asha|Ravi/);
 assert.equal(spoken.at(-1)[1],'te-IN');assert.equal(speechCode('Your attendance is 88 percent.','te-IN'),'en-IN');
 socket.emit('message',JSON.stringify({event:'stop'}));calls.stop();
});

test('every greeting says the full college name',()=>{
 for(const [language,name] of [['English',"Vignan's Institute of Information Technology"],['Telugu','విజ్ఞాన్స్ ఇన్స్టిట్యూట్ ఆఫ్ ఇన్ఫర్మేషన్ టెక్నాలజీ'],['Hindi','विज्ञान्स इंस्टीट्यूट ऑफ इन्फॉर्मेशन टेक्नोलॉजी']])assert.ok(languageFor(language).greeting.includes(name),language);
});

test('with no language chosen the agent asks English or Telugu, naming the college',async()=>{
 const call=session([],null);await wait(5);
 assert.match(languageQuestion[0],/Vignan's Institute of Information Technology.*English or Telugu/);
 call.emit({event:'stop'});assert.ok(call.result().transcript.includes(languageQuestion.join(' ')));
});

test('an exhausted Sarvam key hands over to the next, for replies and for listening',async()=>{
 assert.deepEqual(readConfig({SARVAM_API_KEY_3:'c',SARVAM_API_KEY:'a',SARVAM_API_KEY_2:'b'}).sarvamKeys,['a','b','c']);
 const used=[],sockets=[];
 const sarvam=createSarvam(['a','b'],{log:()=>{},
  fetcher:async(_url,init)=>{const key=init.headers['api-subscription-key'];used.push(key);return key==='a'?new Response('{"error":{"message":"No credits available."}}',{status:402}):new Response('{"choices":[{"message":{"content":"ok"}}]}');},
  Socket:class extends EventEmitter{constructor(_url,{headers}){super();this.key=headers['api-subscription-key'];sockets.push(this);}close(){}}});
 assert.equal(await sarvam.think([]),'ok');assert.equal(await sarvam.think([]),'ok');assert.deepEqual(used,['a','b','b']);
 const errors=[],speech=createSarvam(['a','b'],{log:()=>{},Socket:class extends EventEmitter{constructor(_url,{headers}){super();this.key=headers['api-subscription-key'];sockets.push(this);}close(){}}});
 const ears=speech.listen(8000,{onPartial(){},onFinal(){},onError:e=>errors.push(e)});
 sockets.at(-1).emit('close',1003);assert.equal(sockets.at(-1).key,'b');
 sockets.at(-1).emit('close',1003);assert.equal(sockets.length,2,'stops after trying every key');assert.equal(errors.length,0);ears.close();
});

test('a slow, failed or rate-limited reply is retried so the call carries on',async()=>{
 let n=0;
 const sarvam=createSarvam(['a'],{log:()=>{},fetcher:async()=>{n++;if(n===1)throw new Error('timeout');if(n===2)return new Response('{}',{status:503});return new Response('{"choices":[{"message":{"content":"ok"}}]}');}});
 assert.equal(await sarvam.think([]),'ok');assert.equal(n,3);
});

test('speech recognition reconnects when it drops mid-call, keeping the audio sent meanwhile',async()=>{
 const sockets=[];
 const sarvam=createSarvam(['a'],{log:()=>{},Socket:class extends EventEmitter{constructor(){super();this.readyState=0;this.got=[];sockets.push(this);}send(d){this.got.push(JSON.parse(d).audio);}close(){}}});
 const ears=sarvam.listen(8000,{onPartial(){},onFinal(){},onError(){}});
 sockets[0].readyState=3;sockets[0].emit('close',1006);ears.send('chunk');await wait(20);
 assert.equal(sockets.length,2);sockets[1].readyState=1;sockets[1].emit('open');assert.deepEqual(sockets[1].got,['chunk']);
 ears.close();sockets[1].emit('close',1000);await wait(20);assert.equal(sockets.length,2,'a finished call does not reconnect');
});

test('if the voice fails once, or noise interrupts, the call keeps going',async()=>{
 const socket=new EventEmitter(),sent=[],seen=[];let ears,speaks=0;socket.readyState=1;socket.send=d=>sent.push(JSON.parse(d));socket.close=()=>{};
 const sarvam={speak:async()=>{if(++speaks===2)throw new Error('voice down');return Buffer.alloc(320);},think:async messages=>{seen.push(messages.map(m=>m.role));return 'How is the hostel?';},listen:(_r,h)=>{ears=h;return {send(){},close(){}};}};
 runVoiceSession(socket,{sarvam,details:{students:'Asha',parent:'Ravi',language:'English'},onEnd(){},log:()=>{},silenceMs:10});
 const emit=e=>socket.emit('message',JSON.stringify(e)),marks=()=>sent.filter(e=>e.event==='mark');
 emit({event:'start',stream_sid:'s',start:{}});await wait(5);emit({event:'mark',mark:marks()[0].mark});
 ears.onFinal('Yes.');await wait(5);assert.equal(marks().length,2,'the reply is spoken on the second try');
 ears.onPartial('mmm noise');await wait(30);assert.ok(marks().length>2,'asks again after noise instead of staying silent');
 ears.onFinal('Hello.');await wait(5);assert.ok(seen.at(-1).every((role,i,all)=>role!==all[i-1]),'turns still alternate');
 emit({event:'stop'});
});

test('a call asks the saved questions in order, or the standard ones when none are given',async()=>{
 const {systemPrompt}=await import('../backend/lib/conversation.js');
 const saved=systemPrompt({students:'Asha',language:languageFor('English'),questions:['Is the Wi-Fi good?']});
 assert.match(saved,/1\. Is the Wi-Fi good\?\n   2\. Do you have any other concern/);assert.doesNotMatch(saved,/How is the hostel/);
 assert.match(systemPrompt({students:'Asha',language:languageFor('English')}),/5\. How is the hostel\?\n   6\. How is the college bus/);
});
