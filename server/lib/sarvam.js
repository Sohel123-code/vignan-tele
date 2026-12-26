// Sarvam AI: live speech-to-text, chat replies and text-to-speech. https://docs.sarvam.ai
import WebSocket from 'ws';

const BASE='https://api.sarvam.ai';

async function post(key,path,body){
  const response=await fetch(BASE+path,{method:'POST',signal:AbortSignal.timeout(30000),headers:{'api-subscription-key':key,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const result=await response.json().catch(()=>null);
  if(!response.ok||!result)throw new Error(`Sarvam ${path} failed (${response.status}): ${result?.error?.message||'unreadable response'}`);
  return result;
}
// Phone audio is raw PCM; drop the WAV container if Sarvam sends one.
export function rawPcm(buffer){
  if(buffer.toString('ascii',0,4)!=='RIFF')return buffer;
  for(let i=12;i+8<=buffer.length;){const size=buffer.readUInt32LE(i+4);if(buffer.toString('ascii',i,i+4)==='data')return buffer.subarray(i+8,i+8+size);i+=8+size+(size%2);}
  return Buffer.alloc(0);
}
export function createSarvam(key){
  return {
    async speak(text,language,sampleRate){
      const result=await post(key,'/text-to-speech',{text:text.slice(0,2500),language_code:language,model:'bulbul:v3',speaker:'priya',pace:language==='te-IN'?1.15:1,speech_sample_rate:sampleRate,output_audio_codec:'linear16'});
      return Buffer.concat(result.audios.map(a=>rawPcm(Buffer.from(a,'base64'))));
    },
    async think(messages,{json=false}={}){
      const result=await post(key,'/v2/chat/completions',json
        ?{model:'sarvam-105b',messages,temperature:0.1,max_tokens:4000,reasoning_effort:'low',response_format:{type:'json_object'}}
        :{model:'sarvam-105b-conversations',messages,temperature:0.4,max_tokens:250});
      return result.choices?.[0]?.message?.content?.trim()||'';
    },
    listen(sampleRate,{onPartial,onFinal,onError}){
      const url=`${BASE.replace('https','wss')}/speech-to-text-realtime/ws?language_code=auto&model=saaras:v4&encoding=linear16&sample_rate=${sampleRate}&silence_duration_ms=700`;
      const socket=new WebSocket(url,{headers:{'api-subscription-key':key}});
      const waiting=[];
      const send=chunk=>socket.send(JSON.stringify({event:'audio_input',audio:chunk}));
      socket.on('open',()=>{waiting.splice(0).forEach(send);});
      socket.on('message',data=>{
        let event;try{event=JSON.parse(data);}catch{return;}
        if(event.event==='transcript.partial')onPartial(event.text||'');
        else if(event.event==='transcript.final'&&event.text?.trim())onFinal(event.text.trim());
        else if(event.event==='error')onError(new Error(event.message||'Speech recognition failed'));
      });
      socket.on('error',onError);
      return {
        // Audio that arrives while connecting is kept (up to about 10 seconds).
        send(chunk){if(socket.readyState===WebSocket.OPEN)send(chunk);else if(socket.readyState===WebSocket.CONNECTING&&waiting.length<500)waiting.push(chunk);},
        close(){socket.close();},
      };
    },
  };
}
