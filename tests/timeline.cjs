const fs = require('node:fs')
const assert = require('node:assert/strict')
const code = fs.readFileSync(require('node:path').join(__dirname,'..','timeline.js'),'utf8')
const started=[]
class Context {
  constructor(){this.currentTime=1; this.state='running'}
  resume(){return Promise.resolve()}
  createGain(){return {connect(){}}}
  createAnalyser(){return {connect(){}}}
  createBufferSource(){
    return {playbackRate:{},connect(){},disconnect(){this.gone=true},start(time,skip){this.time=time;this.skip=skip;started.push(this)},stop(at){this.end=at}}
  }
}
const Timeline = new Function('AudioContext',code+';return DubTimeline')(Context)
const v=new EventTarget()
Object.assign(v,{currentTime:0,readyState:4,playbackRate:1,paused:false,seeking:false})
let lines=0
const d=new Timeline(v,()=>lines++)
d.cues=[{start:.75,end:2,buffer:{duration:1.25}},{start:2.2,end:4.7,buffer:{duration:2.5}}]
v.dispatchEvent(new Event('playing'))
assert.equal(started[0].time,1.75)
v.currentTime=.81;d.out.currentTime=1.81;d.advance();assert.equal(lines,1)
v.dispatchEvent(new Event('waiting'));assert(started[0].gone)
d.out.currentTime+=5;v.dispatchEvent(new Event('playing'))
assert(Math.abs(started.at(-1).skip-.064)<.001)
assert.equal(lines,1)
v.currentTime=1;d.out.currentTime=7;d.advance();assert.equal(started.at(-1).time,8.2)
d.setOffset(.25); v.currentTime=1.25; d.out.currentTime=7.25;d.advance()
assert.equal(started.at(-1).time,8.45)
v.dispatchEvent(new Event('pause'));assert(started.at(-1).gone)
v.currentTime=2.7;d.out.currentTime=10;v.dispatchEvent(new Event('playing'));assert.equal(lines,2)
assert(Math.abs(started.at(-1).skip-.254)<.001)
v.currentTime+=.3;d.out.currentTime+=.5;d.advance();assert.equal(d.resyncs,1)
console.log('Start, buffering, pause, resume mid-line, timing trim, drift correction and no repeated dialogue passed.')
