// One live call: Exotel audio in -> Sarvam speech-to-text -> chat model -> text-to-speech -> Exotel.
// Protocol: https://developer.exotel.com/docs/agentstream/websocket-protocol
import {END,languageFor,languageQuestion,speechCode,systemPrompt} from './conversation.js';

export function runVoiceSession(socket,{sarvam,details,onEnd,silenceMs=15000,log=console.error}){
  const ask=!details.language,language=languageFor(details.language);
  // Fixed lines follow the language of the latest reply.
  let lines=language;
  const messages=[{role:'system',content:systemPrompt({...details,language,ask})},{role:'user',content:'(The parent picks up the phone.)'}];
  const transcript=[];
  let streamSid,sampleRate=8000,ears,generation=0,speaking=null,thinking=false,greeting=true,ending=false,done=false,silence,prompts=0,marks=0,reason;
  const send=value=>{if(socket.readyState===1)socket.send(JSON.stringify(value));};
  function quiet(){clearTimeout(silence);silence=undefined;}
  function hangUp(why){reason=why;send({event:'stop',stream_sid:streamSid});socket.close();}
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
  // Interruptions can leave two turns from the same side in a row; the model gets them joined.
  const history=()=>messages.reduce((list,m)=>{const last=list.at(-1);if(last?.role===m.role)last.content+=' '+m.content;else list.push({...m});return list;},[]);
  async function reply(){
    const turn=++generation;
    let text;thinking=true;
    try{text=await sarvam.think(history());}catch(e){log(e.message);text='';}
    if(turn!==generation||done)return;
    const marked=text.includes(END);
    text=text.replaceAll(END,'').trim();
    // A reply that still asks something is not the end: wait for the answer.
    const finished=marked&&!/[?？]\W*$/.test(text);
    if(!finished)text||=lines.sorry;
    const code=speechCode(text,lines.code);lines=languageFor(code==='te-IN'?'telugu':code==='hi-IN'?'hindi':'english');
    ending=finished;
    // Every finished call closes with a thank-you, added if the reply has none.
    const content=finished&&!/thank|ధన్యవాద|धन्यवाद/i.test(text)?[text,lines.bye].filter(Boolean):text;
    // One more try for the voice; if it still fails, keep listening so the call carries on.
    try{await say(content,turn).catch(e=>{log(e.message);return say(content,turn);});}
    catch(e){log(e.message);if(finished)hangUp('speech failed');else if(turn===generation&&!done)waitForParent();}
    finally{if(turn===generation)thinking=false;}
  }
  // The parent talking over the agent stops playback. The greeting always plays in full.
  function interrupt(){if(speaking&&!greeting&&!ending){send({event:'clear',stream_sid:streamSid});speaking=null;}}
  function heard(text){
    if(done||ending)return;
    quiet();prompts=0;interrupt();
    messages.push({role:'user',content:text});transcript.push(`Parent: ${text}`);
    void reply();
  }
  function waitForParent(){
    quiet();
    silence=setTimeout(()=>{
      if(done)return;
      // Ask twice whether the parent is there before closing.
      ending=++prompts>2;
      say(ending?lines.bye:lines.still,++generation).catch(e=>{log(e.message);if(ending)hangUp('speech failed');else waitForParent();});
    },silenceMs);
  }
  function finish(){
    if(done)return;done=true;quiet();ears?.close();
    log(`Call ended: ${reason||'closed by the parent, Exotel or the network'}.`);
    onEnd({answered:Boolean(streamSid),transcript:transcript.join('\n'),parentSpoke:transcript.some(l=>l.startsWith('Parent:'))});
  }
  socket.on('message',data=>{
    let event;try{event=JSON.parse(data);}catch{return;}
    if(event.event==='start'&&!streamSid){
      streamSid=event.stream_sid||event.start?.stream_sid;
      sampleRate=Number(event.start?.media_format?.sample_rate)||8000;
      ears=sarvam.listen(sampleRate,{
        // Noise that never becomes a sentence must not leave the line silent for good.
        onPartial:text=>{if(text.trim().length>2){quiet();interrupt();if(!greeting&&!speaking&&!thinking&&!ending)waitForParent();}},
        onFinal:heard,onError:e=>log(e.message),
      });
      say(ask?languageQuestion:language.greeting,++generation).catch(e=>{log(e.message);hangUp('speech failed');});
    }else if(event.event==='media'){ears?.send(event.media?.payload);}
    else if(event.event==='mark'&&event.mark?.name===speaking){
      speaking=null;greeting=false;
      if(ending)hangUp(prompts>2?'no answer from the parent':'conversation completed');else waitForParent();
    }else if(event.event==='stop'){finish();}
  });
  socket.on('close',finish);
  socket.on('error',e=>{log(e.message);finish();});
}
