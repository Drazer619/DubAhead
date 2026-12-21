'use strict';
const $ = id => document.getElementById(id)
const movie = $('movie'), source = $('source')
let current = null
const fmt = x => x.toFixed(1) + ' s'
for (const n of [5,11,16,9,21,32,18,11,26,38,56,29,14,32,53,67,39,21,12,22,44,26,10,18,27,14,6,10,5]) {
  const bar = document.createElement('i')
  bar.style.height = n+'px'
  $('bars').append(bar)
}
function text(id,v){ if ($(id).textContent !== v) $(id).textContent = v }
const outputs={hi:'Hindi',en:'English'}
const selected=()=>$('hi').checked?'hi':'en'
const languages=new Intl.DisplayNames(['en'],{type:'language'})
function sourceLabel(code){
  const name=code?languages.of(code):'Auto-detect'
  text('detected','Source language · '+name)
}
function choose(){
  const lang=selected()
  try{localStorage.setItem('dubLanguage',lang)}catch{}
  if(current){
    const pending=current.timeline?.pending(lang) || (current.job && current.job!==lang)
    $('switching').hidden=!(pending || current.heard && current.heard!==lang)
    text('switching',outputs[lang]+' will start after the buffered lines.')
  }else{
    text('headline','Hear the '+outputs[lang]+' dub')
    text('hint','Share a playing YouTube tab with audio, or try the NASA sample.')
  }
}
try{ if(localStorage.getItem('dubLanguage')==='en') $('en').checked=true }catch{}
$('hi').onchange=$('en').onchange=choose
choose()
function level(){
  movie.volume = Number($('original').value)/100
  if (current?.timeline) current.timeline.gain.gain.value = Number($('speech').value)/100
  text('oval',$('original').value+'%')
  text('sval',$('speech').value+'%')
}
$('original').oninput = $('speech').oninput = level
function align(){
  const ms=Number($('offset').value)
  text('shift',ms===0?'No offset':Math.abs(ms)+' ms '+(ms<0?'earlier':'later'))
  current?.timeline?.setOffset(ms/1000)
}
$('offset').oninput = align
$('resetSync').onclick = ()=>{$('offset').value='0';align()}
$('voice').onchange=()=>{
  const matching=$('voice').value==='match'
  $('voiceHelp').hidden=!matching
  if(matching && Number($('delay').value)<30)$('delay').value='30'
}
$('fs').onclick = () => document.fullscreenElement ? document.exitFullscreen() : $('stage').requestFullscreen()
function controls(busy){
  $('share').hidden=$('alternatives').hidden=$('voice').disabled=$('delay').disabled=busy
  $('stop').hidden=!busy
  $('pause').disabled=true
  text('pause','Pause')
  $('watchHere').hidden=!busy || !current?.tab
  $('audioSignal').hidden=true
}
function stop(message='Stopped',error=false){
  const s = current
  current = null
  if (s) {
    clearInterval(s.timer)
    s.abort.abort()
    s.timeline?.close()
    if(s.rec?.state==='recording') s.rec.stop()
    if (s.stream) s.stream.getTracks().forEach(t=>t.stop())
    s.ctx?.close().catch(()=>{})
    for(const vid of [movie,source]) {
      vid.onended=vid.onerror=vid.onplaying=null
      vid.pause()
      vid.removeAttribute('src')
      vid.load()
    }
    for(const u of s.urls) URL.revokeObjectURL(u)
    fetch('/clear',{method:'POST',headers:{'X-Session':s.id},keepalive:true}).catch(()=>{})
  }
  controls(false)
  sourceLabel(null)
  $('switching').hidden=true
  $('msg').hidden=!error
  $('guide').hidden=false
  text('msg',error?message:'')
  text('phase',error?'Try again':message)
  $('intro').hidden=false
  text('headline',error?'Session unavailable':message)
  text('hint',error?'Check the message beside the player.':'Start another session to hear more.')
}
function fail(s,error){
  if (current!==s) return
  stop(error.name==='NotAllowedError'?'Sharing was cancelled or blocked. Open http://127.0.0.1:48761/ and YouTube in desktop Chrome. Share just the YouTube tab with audio.':error.message || String(error),true)
}
$('stop').onclick=()=>stop()
$('pause').onclick=()=>{
  const s=current
  if(!s?.started)return
  s.paused=!s.paused
  if(s.paused) {
    movie.pause()
  } else {
    if(!s.holding)movie.play().catch(e=>fail(s,e))
  }
  text('pause',s.paused?'Resume':'Pause')
}
window.addEventListener('pagehide',()=>{ if(current)stop() })
function remember(s,obj) {
  const u=URL.createObjectURL(obj)
  s.urls.push(u)
  return u
}
function say(s,cue){
  s.heard=cue.target
  sourceLabel(cue.source)
  if(cue.target===selected() && !s.timeline.pending(cue.target) &&
     (!s.job || s.job===cue.target)) $('switching').hidden=true
  const row=document.createElement('div'),tag=document.createElement('span'),msg=document.createElement('div')
  const mm=Math.floor(cue.start/60),ss=String(Math.floor(cue.start%60)).padStart(2,'0')
  tag.textContent=(cue.voice?'B':'A')+'  '+mm+':'+ss
  const b=document.createElement('b')
  b.lang=cue.target
  b.textContent=cue.text
  msg.append(b)
  const detail=document.createElement('div')
  detail.className='detail'
  detail.textContent=languages.of(cue.source)+' → '+outputs[cue.target]
  if(s.voice==='match') detail.textContent+=cue.matched?' · AI voice match':' · Standard voice'
  if(cue.english) detail.textContent+=' · '+cue.english
  msg.append(detail)
  row.append(tag,msg)
  if(!s.hasLine) $('notes').replaceChildren()
  s.hasLine=true
  $('notes').prepend(row)
  while($('notes').children.length>6) $('notes').lastChild.remove()
}

async function pump(s){
  if(current!==s||s.busy||!s.pcm.length) return
  const windowSize=s.windowSize
  if(!s.done && s.pcm.length<windowSize) return
  s.busy=true
  const body=s.pcm.slice(0,windowSize)
  const more=!s.done||s.pcm.length>windowSize
  const t=performance.now()
  try{
    s.job=selected()
    const r=await fetch('/chunk?voice='+s.voice+'&target='+s.job+'&more='+(more?1:0),{
      method:'POST',body,headers:{'Content-Type':'application/octet-stream','X-Session':s.id},signal:s.abort.signal
    })
    if(!r.ok) throw new Error('The local speech engine returned '+r.status+'. Restart DubAhead if this continues.')
    const data=await r.json()
    if(current!==s) return
    if(data.target!==s.job)throw Error('The server is using a different language version. Restart DubAhead and refresh.')
    if(data.source && !s.hasLine) sourceLabel(data.source)
    await s.timeline.add(data.cues,s.ready)
    if(current!==s)return
    s.job=null
    s.ready+=data.used/16000
    s.pcm=s.pcm.slice(data.used)
    s.count++
    text('speed',fmt((performance.now()-t)/1000)+' / '+fmt(data.used/16000))
    s.busy=false
    pump(s)
  }catch(err){ fail(s,err) }
}
function tick(s){
  if(current!==s) return
  const pos=movie.currentTime
  const lag=s.received-pos
  const ahead=s.ready-pos
  const drained=s.done&&!s.busy&&!s.pcm.length
  const needed=Math.max(0,-s.timeline.offset)
  if(s.timeline.audible())s.lastSignal=performance.now()
  $('audioSignal').hidden=!(s.started && !s.holding && !s.paused && performance.now()-s.lastSignal<180)
  text('lag',fmt(Math.max(0,lag)))
  text('lead',fmt(Math.max(0,ahead)))
  if(s.tab && s.received>5 && !s.signal){
    text('notes','No audio detected yet. Check the video is playing and tab audio is shared.')
  }else if(s.tab && s.signal && !s.hasLine){
    text('notes','Tab audio detected. Listening for speech…')
  }
  if (!s.started) {
    text('hint',s.received<s.delay?'Buffering the picture and voices · '+fmt(s.received)+' of '+s.delay+' s':'Finishing the first lines…')
    if((s.received>=s.delay && s.ready>needed+.1 || drained) && movie.readyState>=2){
      s.started=true
      movie.play().catch(e=>fail(s,e))
      $('intro').hidden=true
      $('pause').disabled=false
    }else return
  }
  if(s.paused) {
    text('phase',s.tab?'Paused · original tab still playing':'Paused · buffering ahead')
    if(lag>s.delay+100)fail(s,Error('The pause reached the buffer limit. Start another session to continue.'))
    return
  }
  if(ahead<.12+needed && !drained && !s.holding){
    s.holding=true
    s.holds++
    movie.pause()
  }
  if(s.holding && (ahead>1+needed || drained)){
    s.holding=false
    movie.play().catch(e=>fail(s,e))
  }
  text('phase',s.holding?'Waiting for the dub…':(s.count+(s.count===1?' chunk':' chunks')+' · '+s.holds+(s.holds===1?' pause':' pauses')))
  if(s.holding || movie.paused) return
  s.timeline.advance()
}

function spool(s){
  const mime='video/webm;codecs=vp8,opus'
  if(!MediaRecorder.isTypeSupported(mime)||!MediaSource.isTypeSupported(mime)){
    throw Error('This test needs desktop Chrome with VP8 and Opus playback.')
  }
  const ms=new MediaSource(), queue=[]
  movie.src=remember(s,ms)
  let sb,finished=false
  function append(){
    if(current!==s||!sb||sb.updating||ms.readyState!=='open')return
    try{
      if(sb.buffered.length && movie.currentTime-sb.buffered.start(0)>22){
        sb.remove(0,movie.currentTime-12)
      }else if(queue.length)sb.appendBuffer(queue.shift())
      else if(finished)ms.endOfStream()
    }catch(e){fail(s,e)}
  }
  ms.onsourceopen=()=>{
    if (current!==s||sb) return
    try{
      sb=ms.addSourceBuffer(mime)
      sb.onupdateend=append
      sb.onerror=()=>fail(s,Error('Chrome could not decode the delayed video.'))
      append()
    }catch(e){fail(s,e)}
  }
  s.rec=new MediaRecorder(s.stream,{mimeType:mime,videoBitsPerSecond:2400000,audioBitsPerSecond:128000})
  let chain=Promise.resolve()
  s.rec.ondataavailable=ev=>{
    if(!ev.data.size)return
    chain=chain.then(async()=>{
      const bytes=await ev.data.arrayBuffer()
      if(current===s){queue.push(bytes);append()}
    }).catch(e=>fail(s,e))
  }
  s.rec.onstop=()=>chain.then(()=>{finished=true;append()})
  s.rec.onerror=ev=>fail(s,ev.error)
  movie.onended=()=>{if(current===s)stop('Playback complete')}
  movie.onerror=()=>fail(s,Error(movie.error?.message||'Unsupported playback format.'))
  s.rec.start(240)
}

async function launch(kind,file){
  if(current)return
  const s=current={id:crypto.randomUUID(),tab:kind==='tab',urls:[],abort:new AbortController(),pcm:new Int16Array(),
    ready:0,received:0,count:0,holds:0,voice:$('voice').value,delay:Number($('delay').value)}
  s.windowSize=(s.delay>=30?12:s.delay>=15?9:6)*16000
  controls(true)
  sourceLabel(null)
  $('switching').hidden=true
  $('guide').hidden=true
  $('msg').hidden=true
  text('phase','Preparing')
  text('headline',kind==='tab'?'Choose your YouTube tab':'Starting the local stream')
  text('hint',kind==='tab'?'Include tab audio, then come back here.':'Reading the audio as the video plays.')
  text('notes','Waiting for the first spoken line…')
  for(const id of ['speed','lead','lag'])text(id,'—')
  try{
    s.timeline=new DubTimeline(movie,c=>say(s,c))
    level()
    align()
    s.ctx=new AudioContext({sampleRate:16000})
    const resume=s.ctx.resume()
    if(kind==='tab'){
      if(!navigator.mediaDevices?.getDisplayMedia)throw Error('Open DubAhead and YouTube together in desktop Chrome for tab sharing.')
      const stream=await navigator.mediaDevices.getDisplayMedia({
        video:{displaySurface:'browser',width:{ideal:1280,max:1280},height:{ideal:720,max:720},frameRate:{ideal:24,max:30}},
        audio:{suppressLocalAudioPlayback:true,echoCancellation:false,noiseSuppression:false,autoGainControl:false},
        selfBrowserSurface:'exclude',surfaceSwitching:'exclude',monitorTypeSurfaces:'exclude',systemAudio:'exclude'
      })
      if(current!==s){stream.getTracks().forEach(t=>t.stop());return}
      s.stream=stream
      if(stream.getVideoTracks()[0]?.getSettings().displaySurface!=='browser')throw Error('Please share only the video tab.')
      if(!stream.getAudioTracks().length)throw Error('No tab audio. Enable “Also share tab audio” and try again.')
      stream.getVideoTracks()[0].onended=()=>{if(current===s)stop('Sharing stopped')}
    }else{
      source.src=kind==='sample'?'/sample.mp4':remember(s,file)
      source.muted=true
      await new Promise((resolve,reject)=>{
        source.onloadeddata=resolve
        source.onerror=()=>reject(Error('Could not load this video. Try an MP4 with audio.'))
      })
      if(current!==s)return
      s.stream=source.captureStream()
      if(!s.stream.getAudioTracks().length)throw Error('This video has no readable audio track.')
      source.onended=()=>{
        if(current!==s)return
        s.done=true
        if(s.rec?.state==='recording')s.rec.stop()
        pump(s)
      }
    }
    await Promise.all([resume,s.timeline.awake])
    await s.ctx.audioWorklet.addModule('/pcm.js')
    if(current!==s)return
    s.input=s.ctx.createMediaStreamSource(s.stream)
    s.node=new AudioWorkletNode(s.ctx,'pcm')
    s.node.port.onmessage=ev=>{
      if(current!==s||s.done)return
      if (!s.signal && ev.data.some(v=>Math.abs(v)>200)) s.signal=true
      const pcm=new Int16Array(s.pcm.length+ev.data.length)
      pcm.set(s.pcm);pcm.set(ev.data,s.pcm.length)
      s.pcm=pcm
      s.received+=ev.data.length/16000
      if(pcm.length>16000*40){fail(s,Error('Processing is too far behind. Close other heavy apps and retry.'));return}
      pump(s)
    }
    s.input.connect(s.node)
    s.node.connect(s.ctx.destination)
    spool(s)
    if(kind!=='tab') await source.play()
    if(current!==s)return
    text('headline','Building the first dub')
    text('phase','Buffering')
    s.timer=setInterval(()=>tick(s),25)
  }catch(e){fail(s,e)}
}
$('share').onclick=()=>launch('tab')
$('demo').onclick=()=>launch('sample')
$('file').onchange=e=>{
  const target=e.target, file=target.files[0]
  target.value=''
  if(file)launch('file',file)
}
