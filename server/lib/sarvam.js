// Sarvam AI: live speech-to-text, chat replies and text-to-speech. https://docs.sarvam.ai
import WebSocket from 'ws';

const BASE='https://api.sarvam.ai';

// Phone audio is raw PCM; drop the WAV container if Sarvam sends one.
export function rawPcm(buffer){
  if(buffer.toString('ascii',0,4)!=='RIFF')return buffer;
  for(let i=12;i+8<=buffer.length;){const size=buffer.readUInt32LE(i+4);if(buffer.toString('ascii',i,i+4)==='data')return buffer.subarray(i+8,i+8+size);i+=8+size+(size%2);}
  return Buffer.alloc(0);
}
// With several keys, one that runs out of credits or is refused hands over to the next.
export function createSarvam(keys,{fetcher=fetch,Socket=WebSocket,log=console.error}={}){
  const list=[keys].flat().filter(Boolean);let current=0;
  function next(used,reason){
    if(list.length<2||current!==used)return;
    current=(used+1)%list.length;
    log(`Sarvam key ${used+1} failed (${reason}); switching to key ${current+1} of ${list.length}.`);
  }
  async function post(path,body){
    for(let attempt=1,index=current;;attempt++){
      const response=await fetcher(BASE+path,{method:'POST',signal:AbortSignal.timeout(30000),headers:{'api-subscription-key':list[index],'Content-Type':'application/json'},body:JSON.stringify(body)});
      const result=await response.json().catch(()=>null);
      if(response.ok&&result)return result;
      // 402: no credits. 401/403: bad key. 429: this key is rate limited, so only this request moves on.
      const dead=[401,402,403].includes(response.status);
      if(attempt<list.length&&(dead||response.status===429)){
        if(dead){next(index,response.status);index=current;}else index=(index+1)%list.length;
        continue;
      }
      throw new Error(`Sarvam ${path} failed (${response.status}): ${result?.error?.message||'unreadable response'}`);
    }
  }
  return {
    async speak(text,language,sampleRate){
      const result=await post('/text-to-speech',{text:text.slice(0,2500),language_code:language,model:'bulbul:v3',speaker:'priya',pace:language==='te-IN'?1.15:1,speech_sample_rate:sampleRate,output_audio_codec:'linear16'});
      return Buffer.concat(result.audios.map(a=>rawPcm(Buffer.from(a,'base64'))));
    },
    async think(messages,{json=false}={}){
      const result=await post('/v2/chat/completions',json
        ?{model:'sarvam-105b',messages,temperature:0.1,max_tokens:4000,reasoning_effort:'low',response_format:{type:'json_object'}}
        :{model:'sarvam-105b-conversations',messages,temperature:0.4,max_tokens:250});
      return result.choices?.[0]?.message?.content?.trim()||'';
    },
    listen(sampleRate,{onPartial,onFinal,onError}){
      const url=`${BASE.replace('https','wss')}/speech-to-text-realtime/ws?language_code=auto&model=saaras:v4&encoding=linear16&sample_rate=${sampleRate}&silence_duration_ms=700`;
      const waiting=[];let socket,closed=false,switches=0;
      const send=chunk=>socket.send(JSON.stringify({event:'audio_input',audio:chunk}));
      function connect(){
        const used=current,own=socket=new Socket(url,{headers:{'api-subscription-key':list[used]}});
        let retried=false;
        // A key that is out of credits or refused: carry on listening with the next one.
        const retry=reason=>{
          if(retried||closed||switches>=list.length-1)return false;
          retried=true;switches++;next(used,reason);own.close();connect();return true;
        };
        own.on('open',()=>{waiting.splice(0).forEach(send);});
        own.on('message',data=>{
          let event;try{event=JSON.parse(data);}catch{return;}
          if(own!==socket)return;
          if(event.event==='transcript.partial')onPartial(event.text||'');
          else if(event.event==='transcript.final'&&event.text?.trim())onFinal(event.text.trim());
          else if(event.event==='error'){
            if(!([401,402,403,429].includes(event.status_code)&&retry(event.code||event.status_code)))onError(new Error(event.message||'Speech recognition failed'));
          }
        });
        own.on('close',code=>{if(code===1003&&own===socket)retry('speech recognition refused the key');});
        own.on('error',e=>{
          if(own!==socket)return;
          const status=Number(/Unexpected server response: (\d+)/.exec(e.message)?.[1]);
          if(!([401,402,403,429].includes(status)&&retry(status)))onError(e);
        });
      }
      connect();
      return {
        // Audio that arrives while connecting is kept (up to about 10 seconds).
        send(chunk){if(socket.readyState===WebSocket.OPEN)send(chunk);else if(socket.readyState===WebSocket.CONNECTING&&waiting.length<500)waiting.push(chunk);},
        close(){closed=true;socket.close();},
      };
    },
  };
}
