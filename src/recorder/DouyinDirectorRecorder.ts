/** Copyright (c) 2026 zxy041013 (https://github.com/zxy041013/mech-particle-lab) | SPDX-License-Identifier: AGPL-3.0-or-later */
import { DOUYIN_DURATION_SEC, DOUYIN_STORYBOARD, StoryboardCue } from '../vision/VirtualHandChoreographer';

export interface RecorderHooks {
  videoEl: HTMLVideoElement;
  glCanvas: HTMLCanvasElement;
  overlayCanvas: HTMLCanvasElement;
  getAudioStream: () => MediaStream | null;
  getCameraOpacity: () => number;
  onStatusToast: (msg: string) => void;
  onStateChange: (recording: boolean) => void;
}

/**
 * In-app 30-second Douyin Real-Hand Director Teleprompter & 1-Click Video Recorder.
 * Prefers full-tab capture (`getDisplayMedia` with `preferCurrentTab`) so all glassmorphic
 * HUD panels & principle cards are recorded cleanly, with automatic composite-canvas fallback.
 */
export class DouyinDirectorRecorder {
  private hooks: RecorderHooks;
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private displayStream: MediaStream | null = null;
  private compositeCanvas: HTMLCanvasElement | null = null;
  private compositeCtx: CanvasRenderingContext2D | null = null;
  private compositeRaf = 0;

  public isRecording = false;
  public elapsedSec = 0;
  private startMs = 0;

  // Teleprompter DOM elements
  private barEl = document.getElementById('director-bar')!;
  private timerEl = document.getElementById('director-timer')!;
  private progressEl = document.getElementById('director-progress-fill')!;
  private cueNowEl = document.getElementById('director-cue-now')!;
  private cueNextEl = document.getElementById('director-cue-next')!;

  constructor(hooks: RecorderHooks) {
    this.hooks = hooks;
  }

  public async start(): Promise<void> {
    if (this.isRecording) return;

    let videoStream: MediaStream | null = null;
    let usingComposite = false;

    // Try capturing full current browser tab first (includes CSS HUD, principle cards, webcam, WebGL2!)
    try {
      if (navigator.mediaDevices && 'getDisplayMedia' in navigator.mediaDevices) {
        const displayOpts = {
          video: {
            frameRate: { ideal: 60, max: 60 },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
          preferCurrentTab: true,
        } as DisplayMediaStreamOptions;
        this.displayStream = await navigator.mediaDevices.getDisplayMedia(displayOpts);
        videoStream = this.displayStream;
      }
    } catch {
      // User dismissed tab selector or browser doesn't support it => seamless canvas composite fallback
      usingComposite = true;
    }

    if (!videoStream) {
      usingComposite = true;
      videoStream = this.createCompositeCanvasStream();
    }

    // Mix synthesized mechanical foley audio if available
    const finalTracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];
    const audioStream = this.hooks.getAudioStream();
    if (audioStream) {
      for (const t of audioStream.getAudioTracks()) {
        finalTracks.push(t);
      }
    }
    const combinedStream = new MediaStream(finalTracks);

    // Choose best Douyin-friendly codec supported by the browser (prefer MP4 H.264, fallback WebM VP9/VP8)
    const mimeCandidates = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';

    this.chunks = [];
    this.mediaRecorder = new MediaRecorder(
      combinedStream,
      mimeType
        ? { mimeType, videoBitsPerSecond: 10_000_000 }
        : { videoBitsPerSecond: 10_000_000 }
    );

    this.mediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) this.chunks.push(ev.data);
    };

    this.mediaRecorder.onstop = () => {
      const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(this.chunks, { type: mimeType || 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      a.href = url;
      a.download = `mechlab-douyin-hand-${stamp}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      this.hooks.onStatusToast(`✅ 录制完成！已自动下载 ${a.download}`);
    };

    // Stop cleanly if user clicks Chrome's native "Stop sharing" button
    const vTrack = videoStream.getVideoTracks()[0];
    if (vTrack) {
      vTrack.onended = () => {
        if (this.isRecording) this.stop();
      };
    }

    this.isRecording = true;
    this.elapsedSec = 0;
    this.startMs = performance.now();
    this.barEl.classList.remove('hidden');
    this.hooks.onStateChange(true);
    this.mediaRecorder.start(250);

    this.hooks.onStatusToast(
      usingComposite
        ? '🔴 30s 抖音跟拍录制已开始（画布直录模式），请按顶部提词做手势'
        : '🔴 30s 抖音跟拍录制已开始（全界面高清录屏），请按顶部提词做手势'
    );
  }

  public stop(): void {
    if (!this.isRecording) return;
    this.isRecording = false;
    this.barEl.classList.add('hidden');
    this.hooks.onStateChange(false);

    if (this.compositeRaf) {
      cancelAnimationFrame(this.compositeRaf);
      this.compositeRaf = 0;
    }

    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
    if (this.displayStream) {
      for (const track of this.displayStream.getTracks()) {
        track.stop();
      }
      this.displayStream = null;
    }
  }

  public updateTeleprompter(nowMs: number): void {
    if (!this.isRecording) return;
    this.elapsedSec = (nowMs - this.startMs) / 1000;
    if (this.elapsedSec >= DOUYIN_DURATION_SEC) {
      this.stop();
      return;
    }

    const secStr = String(Math.floor(this.elapsedSec)).padStart(2, '0');
    this.timerEl.textContent = `00:${secStr} / 00:30`;
    this.progressEl.style.width = `${Math.min(100, (this.elapsedSec / DOUYIN_DURATION_SEC) * 100).toFixed(1)}%`;

    let cueIdx = DOUYIN_STORYBOARD.length - 1;
    for (let i = 0; i < DOUYIN_STORYBOARD.length; i++) {
      if (this.elapsedSec >= DOUYIN_STORYBOARD[i].startSec && this.elapsedSec < DOUYIN_STORYBOARD[i].endSec) {
        cueIdx = i;
        break;
      }
    }
    const cur: StoryboardCue = DOUYIN_STORYBOARD[cueIdx];
    const next: StoryboardCue | null = DOUYIN_STORYBOARD[cueIdx + 1] ?? null;
    const rem = Math.max(0, cur.endSec - this.elapsedSec).toFixed(1);

    this.cueNowEl.innerHTML = `<span class="cue-badge">${cur.gestureIcon} ${cur.gestureLabel}</span><span class="cue-desc">${cur.actionHint}</span><span class="cue-rem">${rem}s</span>`;
    this.cueNextEl.textContent = next
      ? `接下来 → ${next.gestureIcon} ${next.gestureLabel}`
      : '即将自动结束并导出视频';
  }

  private createCompositeCanvasStream(): MediaStream {
    if (!this.compositeCanvas) {
      this.compositeCanvas = document.createElement('canvas');
      this.compositeCanvas.width = 1920;
      this.compositeCanvas.height = 1080;
      this.compositeCtx = this.compositeCanvas.getContext('2d')!;
    }
    const ctx = this.compositeCtx!;
    const cw = this.compositeCanvas.width;
    const ch = this.compositeCanvas.height;

    const drawLoop = () => {
      if (!this.isRecording) return;
      // Pitch-black radial studio background
      ctx.fillStyle = '#04070f';
      ctx.fillRect(0, 0, cw, ch);

      // Subtle mirrored webcam layer if live
      const vid = this.hooks.videoEl;
      if (vid.readyState >= 2 && vid.srcObject) {
        ctx.save();
        ctx.globalAlpha = this.hooks.getCameraOpacity();
        ctx.translate(cw, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(vid, 0, 0, cw, ch);
        ctx.restore();
      }

      // Main 200k WebGL2 particles + 2D hand skeleton & leader lines
      ctx.drawImage(this.hooks.glCanvas, 0, 0, cw, ch);
      ctx.drawImage(this.hooks.overlayCanvas, 0, 0, cw, ch);

      this.compositeRaf = requestAnimationFrame(drawLoop);
    };
    this.compositeRaf = requestAnimationFrame(drawLoop);
    return this.compositeCanvas.captureStream(30);
  }
}
