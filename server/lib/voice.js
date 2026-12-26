// One live call: Exotel audio in -> Sarvam speech-to-text -> chat model -> text-to-speech -> Exotel.
// Protocol: https://developer.exotel.com/docs/agentstream/websocket-protocol
import {END,languageFor,languageQuestion,speechCode,systemPrompt} from './conversation.js';

export function runVoiceSession(socket,{sarvam,details,onEnd,silenceMs=12000,log=console.error}){
  const ask=!details.language,language=languageFor(details.language);
  // Fixed lines follow the language of the latest reply.
  let lines=language;
  const messages=[{role:'system',content:systemPrompt({...details,language,ask})},{role:'user',content:'(The parent picks up the phone.)'}];
  const transcript=[];
  let streamSid,sampleRate=8000,ears,generation=0,speaking=null,greeting=true,ending=false,done=false,silence,prompted=false,marks=0;
  const send=value=>{if(socket.readyState===1)socket.send(JSON.stringify(value));};
  function quiet(){clearTimeout(silence);silence=undefined;}
  function hangUp(){send({event:'stop',stream_sid:streamSid});socket.close();}
  async function say(content,turn){
    const parts=[content].flat(),text=parts.join(' ');
    const audio=Buffer.concat(await Promise.all(parts.map(p=>sarvam.speak(p,speechCode(p,lines.code),sampleRate))));
    if(turn!==generation||done)return;
    // 100 ms chunks; the last one is padded to a whole 20 ms frame.
    const frame=sampleRate/50*2,chunk=frame*5,padded=Buffer.concat([audio,Buffer.alloc((frame-audio.length%frame)%frame)]);
    for(let i=0;i<padded.length;i+=chunk)send({event:'media',stream_sid:streamSid,media:{payload:padded.subarray(i,i+chunk).toString('base64')}});
    speaking=String(++marks);
    send({event:'mark',stream_sid:streamSid,mark:{name:speaking}});
    messages.push({role:'assistant',content:text});transcript.push(`Agent: ${text}`);
  }
  async function reply(){
    const turn=++generation;
    let text;
    try{text=await sarvam.think(messages);}catch(e){log(e.message);text='';}
    if(turn!==generation||done)return;
    const finished=text.includes(END);
    text=text.replaceAll(END,'').trim()||(finished?lines.bye:lines.sorry);
    const code=speechCode(text,lines.code);lines=languageFor(code==='te-IN'?'telugu':code==='hi-IN'?'hindi':'english');
    ending=finished;
    try{await say(text,turn);}catch(e){log(e.message);if(finished)hangUp();}
  }
  // The parent talking over the agent stops playback. The greeting always plays in full.
  function interrupt(){if(speaking&&!greeting&&!ending){send({event:'clear',stream_sid:streamSid});speaking=null;}}
  function heard(text){
    if(done||ending)return;
    quiet();prompted=false;interrupt();
    messages.push({role:'user',content:text});transcript.push(`Parent: ${text}`);
    void reply();
  }
  function waitForParent(){
    quiet();
    silence=setTimeout(()=>{
      if(done)return;
      ending=prompted;prompted=true;
      say(ending?lines.bye:lines.still,++generation).catch(e=>{log(e.message);hangUp();});
    },silenceMs);
  }
  function finish(){
    if(done)return;done=true;quiet();ears?.close();
    onEnd({answered:Boolean(streamSid),transcript:transcript.join('\n'),parentSpoke:transcript.some(l=>l.startsWith('Parent:'))});
  }
  socket.on('message',data=>{
    let event;try{event=JSON.parse(data);}catch{return;}
    if(event.event==='start'&&!streamSid){
      streamSid=event.stream_sid||event.start?.stream_sid;
      sampleRate=Number(event.start?.media_format?.sample_rate)||8000;
      ears=sarvam.listen(sampleRate,{
        onPartial:text=>{if(text.trim().length>2){quiet();interrupt();}},
        onFinal:heard,onError:e=>log(e.message),
      });
      say(ask?languageQuestion:language.greeting,++generation).catch(e=>{log(e.message);hangUp();});
    }else if(event.event==='media'){ears?.send(event.media?.payload);}
    else if(event.event==='mark'&&event.mark?.name===speaking){
      speaking=null;greeting=false;
      if(ending)hangUp();else waitForParent();
    }else if(event.event==='stop'){finish();}
  });
  socket.on('close',finish);
  socket.on('error',e=>{log(e.message);finish();});
}
