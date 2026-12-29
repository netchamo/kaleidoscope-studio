// GPL-2.0-or-later. Decodes one stretch of H.264 and encodes it again with x264. Messages in: {init} | {id, chunks, avcC, codec, w, h, fps, crf, preset, max}
let E = null, ready = null;
function load() {
  return ready || (ready = (async () => {
    const m = await WebAssembly.compile(await (await fetch(new URL('x264.wasm', self.location.href))).arrayBuffer()), imp = {};
    for (const i of WebAssembly.Module.imports(m)) (imp[i.module] ||= {})[i.name] = i.name === 'proc_exit' ? c => { throw new Error('exit ' + c); } : i.name === 'fd_write' ? () => 0 : () => 8;   // no files
    E = (await WebAssembly.instantiate(m, imp)).exports; if (E._initialize) E._initialize();
  })());
}
let cv = null;
// Some phones hand decoded pictures over in full range (0-255) whatever the stream says; the output is labelled limited (16-235).
// Left alone that adds 14% contrast and saturation. full = measured on a black and white card before the export starts.
const LY = Uint8Array.from({ length: 256 }, (_, v) => Math.round(16 + v * 219 / 255)), LC = Uint8Array.from({ length: 256 }, (_, v) => Math.round(128 + (v - 128) * 224 / 255));
async function put(f, w, h, full) {
  await fill(f, w, h); if (!full) return;
  const mem = new Uint8Array(E.memory.buffer); for (let i = 0; i < 3; i++) { const p = E.enc_plane(i), s = E.enc_stride(i), pw = i ? w >> 1 : w, ph = i ? h >> 1 : h, L = i ? LC : LY; for (let y = 0; y < ph; y++) for (let o = p + y * s, e = o + pw; o < e; o++) mem[o] = L[mem[o]]; }
}
async function probe(j) {   // left half black, right half white: what do they look like by the time they reach the encoder
  await load(); if (E.enc_open(j.w, j.h, 30, 1, 3000, 0, 0, 0, 0, 60, 0, 1)) throw new Error('x264'); let fr = null, err = null;
  const dec = new VideoDecoder({ output: f => { if (fr) f.close(); else fr = f; }, error: e => { err = e; } }); dec.configure({ codec: j.codec, description: j.avcC, codedWidth: j.w, codedHeight: j.h });
  for (const c of j.chunks) dec.decode(new EncodedVideoChunk({ type: c.key ? 'key' : 'delta', timestamp: c.pts, data: c.data })); await dec.flush(); if (err || !fr) throw err || new Error('no picture');
  const format = fr.format, flag = fr.colorSpace && fr.colorSpace.fullRange; await fill(fr, j.w, j.h); fr.close(); dec.close();
  const mem = new Uint8Array(E.memory.buffer), p = E.enc_plane(0), s = E.enc_stride(0), m = x0 => { let a = 0, n = 0; for (let y = j.h >> 2; y < j.h * 3 >> 2; y += 4) for (let x = x0; x < x0 + (j.w >> 2); x += 4) { a += mem[p + y * s + x]; n++; } return a / n; };
  const lo = m(j.w >> 3), hi = m(j.w * 5 >> 3); E.enc_close(); postMessage({ id: j.id, probe: true, lo, hi, format, flag });
}
async function fill(f, w, h) {   // one picture into the encoder, 4:2:0
  const plane = i => [E.enc_plane(i), E.enc_stride(i)]; let mem;
  if (f.format === 'I420' || f.format === 'NV12') {
    const b = new Uint8Array(f.allocationSize()), L = await f.copyTo(b); mem = new Uint8Array(E.memory.buffer);
    const copy = (i, cw, ch) => { const [p, s] = plane(i); for (let y = 0; y < ch; y++) mem.set(b.subarray(L[i].offset + y * L[i].stride, L[i].offset + y * L[i].stride + cw), p + y * s); };
    copy(0, w, h);
    if (f.format === 'I420') { copy(1, w >> 1, h >> 1); copy(2, w >> 1, h >> 1); return; }
    const [u, us] = plane(1), [v, vs] = plane(2); for (let y = 0; y < h >> 1; y++) for (let x = 0, o = L[1].offset + y * L[1].stride; x < w >> 1; x++, o += 2) { mem[u + y * us + x] = b[o]; mem[v + y * vs + x] = b[o + 1]; }
    return;
  }
  cv ||= new OffscreenCanvas(w, h); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } const c = cv.getContext('2d', { willReadFrequently: true }); c.drawImage(f, 0, 0, w, h); const d = c.getImageData(0, 0, w, h).data; mem = new Uint8Array(E.memory.buffer);
  const [p, s] = plane(0), [u, us] = plane(1), [v, vs] = plane(2);
  for (let y = 0; y < h; y++) for (let x = 0, o = y * w * 4; x < w; x++, o += 4) mem[p + y * s + x] = 16.5 + .18259 * d[o] + .61423 * d[o + 1] + .06201 * d[o + 2];
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { const o = (y * w + x) * 4, q = o + w * 4, r = (d[o] + d[o + 4] + d[q] + d[q + 4]) / 4, g = (d[o + 1] + d[o + 5] + d[q + 1] + d[q + 5]) / 4, b = (d[o + 2] + d[o + 6] + d[q + 2] + d[q + 6]) / 4;
    mem[u + (y >> 1) * us + (x >> 1)] = 128.5 - .10064 * r - .33857 * g + .43922 * b; mem[v + (y >> 1) * vs + (x >> 1)] = 128.5 + .43922 * r - .39894 * g - .04027 * b; }
}
async function run(j) {
  await load(); const t0 = performance.now(), rc = E.enc_open(j.w, j.h, j.fps, 1, Math.round(j.crf * 100), j.max || 0, (j.max || 0) * 1.5, j.preset, 0, j.gop, j.bf, j.refs); if (rc) throw new Error('x264 ' + rc);
  const out = [], q = []; let err = null, n = 0, bytes = 0, done = false; const times = [];
  const take = r => { if (r < 0) throw new Error('x264 frame'); if (r > 0) { bytes += r; out.push({ data: j.keep ? new Uint8Array(E.memory.buffer).slice(E.enc_data(), E.enc_data() + r) : null, i: E.enc_pts(), key: !!E.enc_key() }); } };
  const dec = new VideoDecoder({ output: f => q.push(f), error: e => { err = e; } });
  dec.configure({ codec: j.codec, description: j.avcC, codedWidth: j.w, codedHeight: j.h });
  let k = 0;
  for (;;) {
    if (err) throw err;
    if (q.length) { const f = q.shift(); times.push(f.timestamp); await put(f, j.w, j.h, j.full); f.close(); take(E.enc_frame(n++, 0)); if (n % 15 === 0) postMessage({ id: j.id, frames: 15 }); continue; }
    if (k < j.chunks.length) { const c = j.chunks[k++]; dec.decode(new EncodedVideoChunk({ type: c.key ? 'key' : 'delta', timestamp: c.pts, data: c.data })); if (k === j.chunks.length) dec.flush().then(() => { done = true; }, e => { err = e; }); if (dec.decodeQueueSize < 3 && k < j.chunks.length) continue; }
    else if (done && !q.length) break;
    await new Promise(r => setTimeout(r, 1));
  }
  dec.close(); while (E.enc_delayed() > 0) take(E.enc_frame(0, 1));
  const header = new Uint8Array(E.memory.buffer).slice(E.enc_header(), E.enc_header() + E.enc_header_size()); E.enc_close();
  for (const o of out) o.pts = times[o.i];
  postMessage({ id: j.id, done: true, bytes, n, out: j.keep ? out : null, header, ms: performance.now() - t0 }, j.keep ? out.map(o => o.data.buffer) : []);
}
onmessage = async e => { const j = e.data; try { if (j.init) { await load(); if (typeof VideoDecoder === 'undefined') throw new Error('no decoder'); postMessage({ ready: true }); } else if (j.probe) await probe(j); else await run(j); } catch (x) { postMessage({ id: j.id, error: String(x && x.message || x) }); } };
