// The 9:16 live preview canvas (same renderer as the export).
import { drawFrame, drawLive, micIcon, VideoPool } from './stage.js';
import { S } from './state.js';
import { frames } from './framecache.js';

export class Preview {
  constructor(canvas, poolRoot) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.pool = new VideoPool(poolRoot);
    this.live = null;
    this.size = 0;
    // a cache finished / progressed / a bitmap decoded: repaint even while paused
    frames.onChange = () => { this.dirty = true; };
    frames.onBitmap = () => { if (!S.playing) this.dirty = true; };
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }
  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(90, Math.min(720, Math.round(this.canvas.clientWidth * dpr)));
    if (w === this.size) return;
    this.size = w;
    this.canvas.width = w;
    this.canvas.height = Math.round(w * 16 / 9);
    this.dirty = true;
  }
  reset() { this.pool.dispose(); this.dirty = true; }
  render(ref, playing) {
    const P = S.project;
    const { ctx, canvas } = this;
    const s = canvas.width / 1080;
    ctx.setTransform(s, 0, 0, s, 0, 0);
    if (this.live) { drawLive(ctx, 1080, 1920, this.live); return; }
    if (!P) return;
    if (!P.tracks.length) {
      // empty project: light sunken well instead of a black frame
      const dark = matchMedia('(prefers-color-scheme: dark)').matches;
      ctx.fillStyle = dark ? '#192021' : '#F4F2EE';
      ctx.fillRect(0, 0, 1080, 1920);
      micIcon(ctx, [140, 760, 800, 400], dark ? [176, 196, 177] : [176, 196, 177]);
      return;
    }
    const io = {
      frame: (t, r) => this.pool.frameFor(t, r, playing),
      level: (t, r) => (playing ? this.pool.level(t, r) : 0.3),
    };
    drawFrame(ctx, P, ref, io);
  }
}
