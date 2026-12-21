'use strict'
// Schedule rendered PCM against the delayed picture. All coordinates on cues are
// absolute seconds on the video timeline, never time since the HTTP response.
class DubTimeline {
  constructor(video, onLine) {
    this.video = video
    this.line = onLine
    this.out = new AudioContext({latencyHint:'interactive'})
    this.gain = this.out.createGain()
    this.meter = this.out.createAnalyser()
    this.meter.fftSize = 1024
    this.levels = new Float32Array(this.meter.fftSize)
    this.gain.connect(this.meter)
    this.meter.connect(this.out.destination)
    this.cues = []
    this.offset = 0
    this.running = false
    this.resyncs = 0
    this.events = new AbortController()
    this.awake = this.out.resume()
    const bind = (events, fn) => {
      for (const type of events) video.addEventListener(type, fn, {signal:this.events.signal})
    }
    bind(['pause','waiting','seeking','ended','emptied'], () => this.freeze())
    bind(['playing'], () => {
      if(video.paused || video.seeking) return
      this.running = true
      this.reset()
      this.advance()
    })
    bind(['ratechange'], () => this.reset())
  }
  async add(cues, base) {
    const batch = await Promise.all(cues.map(async c => {
      const bytes = Uint8Array.from(atob(c.audio), ch=>ch.charCodeAt(0))
      const buffer = await this.out.decodeAudioData(bytes.buffer)
      return {...c,audio:null,buffer,start:base+c.start,end:base+c.end}
    }))
    this.cues.push(...batch)
  }
  pending(lang) {
    return this.cues.some(c=>!c.noted && c.target!==lang)
  }
  audible(){
    this.meter.getFloatTimeDomainData(this.levels)
    return this.levels.some(n=>Math.abs(n)>.008)
  }
  setOffset(seconds) {
    this.offset = seconds
    this.reset()
    this.advance()
  }
  reset() {
    for (const c of this.cues) {
      if (c.node) {
        try {c.node.stop()} catch {}
        c.node.disconnect()
        c.node = null
      }
    }
    this.anchor = null
  }
  freeze() {
    this.running = false
    this.reset()
  }
  outputTime() {
    // Presentation time at the speakers, including device latency where reported.
    const stamp = this.out.getOutputTimestamp?.()
    const now = this.out.currentTime
    if(stamp && stamp.contextTime>0 && stamp.performanceTime>0) {
      const value = stamp.contextTime + (performance.now()-stamp.performanceTime)/1000
      if(value<=now+.012 && value>now-.5) return Math.min(now,value)
    }
    return now - (this.out.outputLatency||0) - (this.out.baseLatency||0)
  }
  advance() {
    const v = this.video
    if(!this.running || v.paused || v.seeking || v.readyState<2 || this.out.state!=='running') return
    const rate = v.playbackRate
    const pos = v.currentTime - this.offset
    const anchor = this.outputTime() - pos/rate
    // Reanchor on media clock discontinuities. Never accumulate timer error.
    if(this.anchor!==null && Math.abs(anchor-this.anchor)>.085) {
      this.reset()
      this.resyncs++
    }
    if(this.anchor==null) this.anchor=anchor
    while(this.cues.length && this.cues[0].end < pos-2.1) {
      this.cues.shift().node?.disconnect()
    }
    for(const cue of this.cues) {
      if(cue.start > pos+1.25*rate) break
      if(cue.end <= pos) { cue.noted = true; continue }
      if(!cue.node) {
        const onset = this.anchor + cue.start/rate
        const when = Math.max(this.out.currentTime+.004, onset)
        const skip = (when-onset)*rate
        if(skip>=cue.buffer.duration)continue
        const node = this.out.createBufferSource()
        node.buffer = cue.buffer
        node.playbackRate.value = rate
        node.connect(this.gain)
        node.start(when, Math.max(0,skip))
        node.stop(Math.max(when+.001,this.anchor+cue.end/rate))
        cue.node = node
      }
      if(!cue.noted && cue.start<=pos+.015) {
        cue.noted = true
        this.line(cue)
      }
    }
  }
  close() {
    this.events.abort()
    this.freeze()
    this.cues.length = 0
    this.out.close().catch(()=>{})
  }
}
