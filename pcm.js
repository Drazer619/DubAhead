class PCM extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buf = new Int16Array(1024)
    this.n = 0
  }
  process(ins) {
    const channels = ins[0]
    if (channels.length) {
      for (let i = 0; i < channels[0].length; i++) {
        let v = 0
        for (const ch of channels) v += ch[i]
        this.buf[this.n++] = Math.round(Math.min(1, Math.max(-1, v / channels.length)) * 32767)
        if (this.n === this.buf.length) {
          this.port.postMessage(this.buf, [this.buf.buffer])
          this.buf = new Int16Array(1024)
          this.n = 0
        }
      }
    }
    return true
  }
}
registerProcessor('pcm', PCM)
