// Reader for Roland SP-404MKII .SMP sample files
// (as found in EXPORT/PROJECT/<project>/SMPL on the device's SD card).
//
// buffer~ / polybuffer~ can't read these, so the samples are decoded here
// and poked into an existing buffer~.
//
// Layout (worked out from device exports, all integers big-endian):
//   0    "RFWV"
//   4    uint32  length field (not needed for decoding)
//   8    uint32  sample rate
//   12   uint32  channel count
//   16   uint32  bits per sample (only 16 seen / supported)
//   20   device data up to byte 512 (skipped)
//   512  interleaved signed PCM to end of file

const HEADER_BYTES = 512;
const CHUNK_FRAMES = 8192;

exports.isSmp = (path) => /\.smp$/i.test(path || "");

// Returns { srate, chans, bits, frames }, throws if the file can't be used.
exports.readHeader = (path) => {
    const f = new File(path, "read");
    if (!f.isopen) throw new Error(`can't open ${path}`);
    try {
        f.byteorder = "big";
        const size = f.eof;
        if (size <= HEADER_BYTES) {
            throw new Error(`${path} has no audio (${size} bytes)`);
        }
        f.position = 0;
        const magic = String.fromCharCode.apply(null, f.readbytes(4));
        if (magic !== "RFWV") {
            throw new Error(`${path} is not an SP-404MKII sample (header "${magic}")`);
        }
        const fields = f.readint32(4);
        const srate = fields[1];
        const chans = fields[2];
        const bits = fields[3];
        if (bits !== 16) throw new Error(`${path}: ${bits}-bit samples are not supported`);
        if (chans < 1 || chans > 64) throw new Error(`${path}: bad channel count ${chans}`);
        if (srate < 1000 || srate > 768000) throw new Error(`${path}: bad sample rate ${srate}`);

        const frames = Math.floor((size - HEADER_BYTES) / (chans * 2));
        return { srate, chans, bits, frames };
    } finally {
        f.close();
    }
};

// Resize buffer~ `bufferName` to fit the file and fill it. Returns the header.
exports.loadIntoBuffer = (path, bufferName, header) => {
    const h = header || exports.readHeader(path);
    const buf = new Buffer(bufferName);
    buf.send("sizeinsamps", h.frames, h.chans);
    buf.send("sr", h.srate);

    const f = new File(path, "read");
    if (!f.isopen) throw new Error(`can't open ${path}`);
    try {
        f.byteorder = "big";
        f.position = HEADER_BYTES;
        const scale = 1 / 32768;
        const chanData = [];
        for (let c = 0; c < h.chans; c++) chanData.push(new Array(CHUNK_FRAMES));

        for (let start = 0; start < h.frames; start += CHUNK_FRAMES) {
            const n = Math.min(CHUNK_FRAMES, h.frames - start);
            const raw = f.readint16(n * h.chans);
            const got = Math.floor(raw.length / h.chans);
            for (let c = 0; c < h.chans; c++) {
                const out = got === CHUNK_FRAMES ? chanData[c] : new Array(got);
                for (let i = 0; i < got; i++) out[i] = raw[i * h.chans + c] * scale;
                buf.poke(c + 1, start, out);
            }
            if (got < n) break; // truncated file, keep what was read
        }
    } finally {
        f.close();
    }
    return h;
};
