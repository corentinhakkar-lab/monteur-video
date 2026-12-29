// Export MP4 : chaque image est composée à l'instant exact, puis encodée. Rien ne quitte l'appareil.
import { MB, SR } from './media.js';
import { outSize } from './render.js';
import { buildMix } from './audio.js';

let aacReady = null;
async function ensureAac() {
  if (await MB.canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: SR, bitrate: 192000 })) return true;
  return aacReady ??= (async () => { globalThis[Symbol.for('@mediabunny/aac-encoder:workerUrl')] = new URL('../lib/mediabunny-aac-encoder.worker.js', import.meta.url).href; const m = await import('../lib/mediabunny-aac-encoder.min.mjs'); m.registerAacEncoder(); return MB.canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: SR, bitrate: 192000 }); })();
}

export async function exportVideo({ core, media, stage, onProgress, signal }) {
  const { P } = core, [W, H] = outSize(P), fps = P.fmt.fps, stop = () => { if (signal.aborted) throw new DOMException('Annulé', 'AbortError'); };
  const bpp = { max: 0.2, high: 0.13, light: 0.07 }[P.fmt.q] || 0.13, bitrate = Math.round(W * H * fps * bpp);
  const opts = { width: W, height: H, bitrate, frameRate: fps };
  const codec = await MB.getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], opts);
  if (!codec) throw new Error("Ce navigateur ne sait pas encoder de vidéo à cette taille. Essaie en 720p, ou avec Chrome, Edge ou Safari récent.");
  onProgress(0, 'Son'); const mix = await buildMix(core, media, s => onProgress(0, s)); stop();
  const aac = await ensureAac();
  const out = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new MB.BufferTarget() });
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const ctx = cv.getContext('2d', { alpha: false });
  const vs = new MB.CanvasSource(cv, { codec, bitrate, keyFrameInterval: 2, latencyMode: 'quality' }), as = new MB.AudioBufferSource({ codec: aac ? 'aac' : 'opus', bitrate: 192000 });
  out.addVideoTrack(vs, { frameRate: fps }); out.addAudioTrack(as); await out.start();
  const ac = new OfflineAudioContext(2, 1, SR), N = Math.max(1, Math.round(core.outDur * fps)), CH = SR; let ap = 0; const t0 = performance.now();
  const pushAudio = async until => { while (ap < mix[0].length && ap / SR < until) { const n = Math.min(CH, mix[0].length - ap), b = ac.createBuffer(2, n, SR); b.copyToChannel(mix[0].subarray(ap, ap + n), 0); b.copyToChannel(mix[1].subarray(ap, ap + n), 1); await as.add(b); ap += n; } };
  let lock = null; try { lock = await navigator.wakeLock?.request('screen'); } catch { /* facultatif */ }
  try {
    for (let i = 0; i < N; i++) {
      stop(); const t = i / fps; await pushAudio(t + 1);
      await stage.compose(ctx, W, H, Math.min(t + 1e-4, core.outDur - 1e-4)); await vs.add(t, 1 / fps);
      if (i % 5 === 0) { const f = (i + 1) / N, el = (performance.now() - t0) / 1000; onProgress(f, 'Images', el > 2 ? el / f - el : null); await new Promise(r => setTimeout(r)); }
    }
    await pushAudio(Infinity); onProgress(1, 'Finalisation'); await out.finalize();
  } catch (e) { try { await out.cancel(); } catch { /* déjà arrêté */ } throw e; } finally { lock?.release?.(); stage.close(); }
  return { blob: new Blob([out.target.buffer], { type: 'video/mp4' }), W, H, fps, codec, audio: aac ? 'aac' : 'opus', secs: (performance.now() - t0) / 1000 };
}
