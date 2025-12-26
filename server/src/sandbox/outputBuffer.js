class CappedOutputBuffer {
  constructor(maxBytes = 65536) {
    this.maxBytes = maxBytes;
    this.chunks = [];
    this.totalBytes = 0;
    this.truncated = false;
  }

  append(chunk) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    if (this.totalBytes >= this.maxBytes) {
      this.truncated = true;
      return;
    }

    const remaining = this.maxBytes - this.totalBytes;
    if (buf.length > remaining) {
      this.chunks.push(buf.subarray(0, remaining));
      this.totalBytes += remaining;
      this.truncated = true;
    } else {
      this.chunks.push(buf);
      this.totalBytes += buf.length;
    }
  }

  toString() {
    if (this.chunks.length === 0) return '';
    return Buffer.concat(this.chunks, this.totalBytes).toString('utf8');
  }
}

module.exports = { CappedOutputBuffer };
