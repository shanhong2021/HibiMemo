/* Collects mono microphone samples in small batches and posts them to the page. */
class HibiCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = [];
    this.length = 0;
    this.batch = 2048;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel && channel.length) {
      this.buffer.push(channel.slice());
      this.length += channel.length;
      while (this.length >= this.batch) {
        const out = new Float32Array(this.length);
        let offset = 0;
        for (const part of this.buffer) {
          out.set(part, offset);
          offset += part.length;
        }
        this.port.postMessage(out, [out.buffer]);
        this.buffer = [];
        this.length = 0;
      }
    }
    return true;
  }
}

registerProcessor('hibi-capture', HibiCaptureProcessor);
