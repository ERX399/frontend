'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { parseGIF, decompressFrame } from 'gifuct-js';
import type { ParsedFrame } from 'gifuct-js';
import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import { Icon } from '@/components/ui/icon';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { track } from '@/lib/track';

type Tab = 'images' | 'video' | 'gif';
type BgMode = 'white' | 'black' | 'transparent';
type WidthChoice = 'original' | '640' | '480' | '320';

interface SequenceFrame {
  id: string;
  thumb: string;
  source: HTMLCanvasElement;
  width: number;
  height: number;
  name: string;
}

interface DecodedFrame {
  id: string;
  data: ImageData;
  thumb: string;
}

interface GifEncoderLike {
  writeFrame: (
    index: Uint8Array,
    width: number,
    height: number,
    opts: Record<string, unknown>,
  ) => void;
  finish: () => void;
  bytes: () => Uint8Array;
}

const MAX_IMAGES = 100;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const MAX_GIF_BYTES = 50 * 1024 * 1024;
const MAX_OUTPUT_WIDTH = 1280;
const MAX_PREVIEW_EDGE = 720;
const MAX_VIDEO_FRAMES = 200;
const MAX_GIF_FRAMES = 150;
const MAX_GIF_PIXELS = 40_000_000;
const MAX_VIDEO_FILE_SECONDS = 0.2;

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'images', label: '图片合成', icon: 'lucide:images' },
  { id: 'video', label: '视频转 GIF', icon: 'lucide:video' },
  { id: 'gif', label: '编辑 GIF', icon: 'lucide:film' },
];

const RANGE_CLASS =
  'h-2 min-w-0 flex-1 cursor-pointer appearance-none rounded-full bg-muted accent-primary [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary';
const SELECT_CLASS =
  'h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:outline-2 focus-visible:outline-ring';
const FILE_CLASS =
  'flex h-9 w-full min-w-0 items-center border border-input bg-background px-1.5 text-xs file:mr-2 file:cursor-pointer file:border-0 file:bg-primary file:px-2.5 file:py-1 file:text-xs file:text-primary-foreground';

let uidSeed = 0;
const uid = () => `f${Date.now().toString(36)}${(uidSeed++).toString(36)}`;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function resetCanvas(ctx: CanvasRenderingContext2D, bg: BgMode) {
  const { width, height } = ctx.canvas;
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, width, height);
  if (bg === 'white' || bg === 'black') {
    ctx.fillStyle = bg === 'white' ? '#ffffff' : '#000000';
    ctx.fillRect(0, 0, width, height);
  }
}

function drawContain(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceW: number,
  sourceH: number,
) {
  if (sourceW <= 0 || sourceH <= 0) return;
  const { width, height } = ctx.canvas;
  const scale = Math.min(width / sourceW, height / sourceH);
  const dw = Math.max(1, sourceW * scale);
  const dh = Math.max(1, sourceH * scale);
  ctx.drawImage(source, (width - dw) / 2, (height - dh) / 2, dw, dh);
}

/** GIF 只有 1 位透明：把 alpha 归一到 0/255，并返回是否存在透明像素 */
function normalizeAlpha(data: Uint8ClampedArray) {
  let transparent = false;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    if (alpha < 128) {
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      data[i + 3] = 0;
      transparent = true;
    } else if (alpha < 255) {
      data[i + 3] = 255;
    }
  }
  return transparent;
}

function writeCanvasFrame(
  encoder: GifEncoderLike,
  ctx: CanvasRenderingContext2D,
  delay: number,
  repeat?: number,
) {
  const width = ctx.canvas.width;
  const height = ctx.canvas.height;
  const { data } = ctx.getImageData(0, 0, width, height);
  const transparent = normalizeAlpha(data);
  if (!transparent) {
    const palette = quantize(data, 256) as number[][];
    const index = applyPalette(data, palette) as Uint8Array;
    encoder.writeFrame(index, width, height, { palette, delay, repeat });
    return;
  }

  // 量化后再单独指定透明索引：直接把 RGBA 交给 applyPalette 会让
  // 部分不透明像素因为颜色距离被吸到透明色上。
  const palette = quantize(data, 256, {
    format: 'rgba4444',
    oneBitAlpha: true,
  }) as number[][];
  let transparentIndex = palette.findIndex((c) => c.length > 3 && c[3] === 0);
  if (transparentIndex < 0) {
    if (palette.length < 256) palette.push([0, 0, 0, 0]);
    else palette[255] = [0, 0, 0, 0];
    transparentIndex = palette.length - 1;
  }
  const last = palette.length - 1;
  if (transparentIndex !== last) {
    const swap = palette[transparentIndex];
    palette[transparentIndex] = palette[last];
    palette[last] = swap;
    transparentIndex = last;
  }
  const opaquePalette = palette.slice(0, last);
  const index =
    opaquePalette.length > 0
      ? (applyPalette(data, opaquePalette) as Uint8Array)
      : new Uint8Array(width * height);
  for (let i = 0, alpha = 3; i < index.length; i++, alpha += 4) {
    if (data[alpha] < 128) index[i] = transparentIndex;
  }
  encoder.writeFrame(index, width, height, {
    palette,
    delay,
    repeat,
    transparent: true,
    transparentIndex,
  });
}

function ProgressBar({ value, label }: { value: number; label: string }) {
  return (
    <div className="space-y-1.5" aria-live="polite">
      <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
        <span>{label}</span>
        <span>{Math.round(value)}%</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden border border-border bg-muted">
        <div
          className="h-full bg-primary transition-[width] duration-75"
          style={{ width: `${clamp(value, 0, 100)}%` }}
        />
      </div>
    </div>
  );
}

function NumberField({
  id,
  label,
  value,
  min,
  max,
  step,
  onChange,
  suffix,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  suffix?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs">
        {label}
        {suffix ? <span className="text-muted-foreground"> {suffix}</span> : null}
      </Label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange(clamp(n, min, max));
        }}
        className={RANGE_CLASS}
      />
    </div>
  );
}

export default function GifEditorPage() {
  const [tab, setTab] = useState<Tab>('images');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');

  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const pendingUrlsRef = useRef<Set<string>>(new Set());
  const videoUrlRef = useRef<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoLoadRef = useRef(0);
  const videoLoadCancelRef = useRef<(() => void) | null>(null);
  const seekChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const previewTokenRef = useRef(0);

  const startBusy = useCallback((label: string) => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setProgress(0);
    setProgressLabel(label);
    setError('');
    return true;
  }, []);

  const endBusy = useCallback(() => {
    busyRef.current = false;
    if (mountedRef.current) {
      setBusy(false);
      setProgress(0);
      setProgressLabel('');
    }
  }, []);

  const yieldToUi = useCallback(() => new Promise<void>((resolve) => window.setTimeout(resolve, 0)), []);

  // ─── 图片合成 ─────────────────────────────────────────────────────────────
  const [imgFrames, setImgFrames] = useState<SequenceFrame[]>([]);
  const imgFramesRef = useRef<SequenceFrame[]>([]);
  const [imgDelay, setImgDelay] = useState(100);
  const [imgWidth, setImgWidth] = useState<WidthChoice>('original');
  const [imgBg, setImgBg] = useState<BgMode>('white');
  const [imgRepeat, setImgRepeat] = useState(0);

  useEffect(() => {
    imgFramesRef.current = imgFrames;
  }, [imgFrames]);

  const loadImageFrame = useCallback((file: File) => {
    return new Promise<SequenceFrame | null>((resolve) => {
      const url = URL.createObjectURL(file);
      pendingUrlsRef.current.add(url);
      const img = new Image();
      const fail = () => {
        pendingUrlsRef.current.delete(url);
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.onload = () => {
        const naturalWidth = img.naturalWidth;
        const naturalHeight = img.naturalHeight;
        if (!naturalWidth || !naturalHeight) {
          fail();
          return;
        }
        // 按输出上限预先缩一次，避免把 100 张原始大图全留在内存里
        const scale = Math.min(
          1,
          MAX_OUTPUT_WIDTH / naturalWidth,
          4096 / naturalHeight,
        );
        const width = Math.max(1, Math.round(naturalWidth * scale));
        const height = Math.max(1, Math.round(naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          fail();
          return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);

        const thumbCanvas = document.createElement('canvas');
        thumbCanvas.width = 96;
        thumbCanvas.height = 96;
        const thumbCtx = thumbCanvas.getContext('2d');
        if (thumbCtx) {
          const fit = Math.min(96 / width, 96 / height);
          const tw = Math.max(1, width * fit);
          const th = Math.max(1, height * fit);
          thumbCtx.drawImage(canvas, (96 - tw) / 2, (96 - th) / 2, tw, th);
        }
        const thumb = thumbCanvas.toDataURL('image/png');
        thumbCanvas.width = 0;
        thumbCanvas.height = 0;

        pendingUrlsRef.current.delete(url);
        URL.revokeObjectURL(url);
        resolve({ id: uid(), thumb, source: canvas, width, height, name: file.name });
      };
      img.onerror = fail;
      img.src = url;
    });
  }, []);

  const addImages = useCallback(
    async (list: FileList | File[]) => {
      if (busyRef.current) return;
      const images = Array.from(list).filter((f) => f.type.startsWith('image/'));
      if (!images.length) {
        setError('请选择图片文件');
        return;
      }
      const oversized = images.filter((f) => f.size > 50 * 1024 * 1024);
      const valid = images.filter((f) => f.size <= 50 * 1024 * 1024);
      if (!valid.length) {
        setError('单张图片不能超过 50MB');
        return;
      }
      const room = MAX_IMAGES - imgFramesRef.current.length;
      if (room <= 0) {
        setError(`最多只能添加 ${MAX_IMAGES} 张图片`);
        return;
      }
      const accepted = valid.slice(0, room);
      const loaded: (SequenceFrame | null)[] = new Array(accepted.length).fill(null);
      let cursor = 0;
      const worker = async () => {
        while (cursor < accepted.length) {
          if (!mountedRef.current) return;
          const index = cursor++;
          loaded[index] = await loadImageFrame(accepted[index]);
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(4, accepted.length) }, () => worker()),
      );
      const frames = loaded.filter((f): f is SequenceFrame => f !== null);
      if (!mountedRef.current) {
        frames.forEach((frame) => {
          frame.source.width = 0;
          frame.source.height = 0;
        });
        return;
      }
      if (frames.length) {
        setImgFrames((prev) => {
          const next = [...prev, ...frames];
          if (next.length > MAX_IMAGES) {
            next.slice(MAX_IMAGES).forEach((frame) => {
              frame.source.width = 0;
              frame.source.height = 0;
            });
            next.length = MAX_IMAGES;
          }
          imgFramesRef.current = next;
          return next;
        });
      }
      if (oversized.length) {
        setError('已跳过超过 50MB 的图片');
      } else if (valid.length > accepted.length) {
        setError(`最多 ${MAX_IMAGES} 张，已添加前 ${accepted.length} 张`);
      } else if (frames.length < accepted.length) {
        setError(`${accepted.length - frames.length} 张图片无法读取，已跳过`);
      } else {
        setError('');
      }
    },
    [loadImageFrame],
  );

  const removeImage = useCallback((id: string) => {
    const target = imgFramesRef.current.find((f) => f.id === id);
    if (target) {
      target.source.width = 0;
      target.source.height = 0;
    }
    const next = imgFramesRef.current.filter((f) => f.id !== id);
    imgFramesRef.current = next;
    setImgFrames(next);
  }, []);

  const moveImage = useCallback((id: string, delta: number) => {
    const list = [...imgFramesRef.current];
    const index = list.findIndex((f) => f.id === id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= list.length) return;
    const [item] = list.splice(index, 1);
    list.splice(target, 0, item);
    imgFramesRef.current = list;
    setImgFrames(list);
  }, []);

  const clearImages = useCallback(() => {
    imgFramesRef.current.forEach((f) => {
      f.source.width = 0;
      f.source.height = 0;
    });
    imgFramesRef.current = [];
    setImgFrames([]);
    setError('');
  }, []);

  const exportImages = useCallback(async () => {
    const frames = imgFramesRef.current;
    if (!frames.length || !startBusy('准备导出…')) return;
    let canvas: HTMLCanvasElement | null = null;
    try {
      const baseWidth =
        imgWidth === 'original'
          ? Math.min(frames[0].width, MAX_OUTPUT_WIDTH)
          : Number(imgWidth);
      const outWidth = Math.max(1, Math.round(baseWidth));
      const outHeight = Math.max(
        1,
        ...frames.map((f) => Math.round(outWidth * (f.height / f.width))),
      );
      if (outHeight > 4096) {
        throw new Error('输出高度超过 4096px，请换用更小的输出宽度');
      }

      canvas = document.createElement('canvas');
      canvas.width = outWidth;
      canvas.height = outHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('当前浏览器无法创建画布');

      const encoder = GIFEncoder() as GifEncoderLike;
      // gifenc 的 repeat 是额外循环次数：0 = 无限，-1 = 只播放一次
      const repeat = imgRepeat === 0 ? 0 : imgRepeat - 1;
      for (let i = 0; i < frames.length; i++) {
        if (!mountedRef.current) throw new Error('已取消');
        resetCanvas(ctx, imgBg);
        drawContain(ctx, frames[i].source, frames[i].width, frames[i].height);
        writeCanvasFrame(
          encoder,
          ctx,
          imgDelay,
          i === 0 ? repeat : undefined,
        );
        setProgress(((i + 1) / frames.length) * 100);
        setProgressLabel(`正在编码第 ${i + 1} / ${frames.length} 帧`);
        await yieldToUi();
      }
      encoder.finish();
      if (!mountedRef.current) return;
      const blob = new Blob([encoder.bytes()], { type: 'image/gif' });
      downloadBlob(blob, '我的动图.gif');
      track('使用工具', {
        工具: 'GIF 编辑器',
        动作: '导出',
        来源: '图片合成',
        帧数: frames.length,
      });
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : '导出失败，请重试');
      }
    } finally {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      endBusy();
    }
  }, [endBusy, imgBg, imgDelay, imgRepeat, imgWidth, startBusy, yieldToUi]);

  // ─── 视频转 GIF ───────────────────────────────────────────────────────────
  const [videoMeta, setVideoMeta] = useState<{
    width: number;
    height: number;
    duration: number;
    name: string;
    size: number;
  } | null>(null);
  const [videoStart, setVideoStart] = useState(0);
  const [videoEnd, setVideoEnd] = useState(0);
  const [fps, setFps] = useState(10);
  const [videoWidth, setVideoWidth] = useState<WidthChoice>('original');
  const [videoBg, setVideoBg] = useState<BgMode>('white');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState('');

  const disposeVideo = useCallback(() => {
    videoLoadCancelRef.current?.();
    videoLoadCancelRef.current = null;
    const video = videoRef.current;
    videoRef.current = null;
    if (video) {
      video.pause();
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
    }
    if (videoUrlRef.current) {
      URL.revokeObjectURL(videoUrlRef.current);
      videoUrlRef.current = null;
    }
  }, []);

  const seekVideo = useCallback(
    (video: HTMLVideoElement, time: number, isStale?: () => boolean) => {
      const run = () =>
        new Promise<void>((resolve, reject) => {
          if (isStale?.()) {
            resolve();
            return;
          }
          const duration = Number.isFinite(video.duration) ? video.duration : time;
          const target = Math.max(0, Math.min(time, Math.max(0, duration - 0.02)));
          if (Math.abs(video.currentTime - target) < 0.001 && video.readyState >= 2) {
            resolve();
            return;
          }
          let settled = false;
          let timer = 0;
          const onSeeked = () => finish();
          const onError = () => finish(new Error('视频解码失败，请换一个文件试试'));
          const onAbort = () => finish();
          const onData = () => {
            if (video.readyState >= 2) finish();
          };
          const cleanup = () => {
            video.removeEventListener('seeked', onSeeked);
            video.removeEventListener('error', onError);
            video.removeEventListener('emptied', onAbort);
            video.removeEventListener('abort', onAbort);
            video.removeEventListener('loadeddata', onData);
            window.clearTimeout(timer);
          };
          const finish = (err?: Error) => {
            if (settled) return;
            settled = true;
            cleanup();
            if (err) reject(err);
            else resolve();
          };
          timer = window.setTimeout(
            () => finish(new Error('视频定位超时，请换一个文件试试')),
            10_000,
          );
          video.addEventListener('seeked', onSeeked);
          video.addEventListener('error', onError);
          video.addEventListener('emptied', onAbort);
          video.addEventListener('abort', onAbort);
          video.addEventListener('loadeddata', onData);
          if (Math.abs(video.currentTime - target) < 0.001) {
            video.currentTime = Math.min(target + 0.001, Math.max(0, duration - 0.001));
          } else {
            video.currentTime = target;
          }
        });
      const job = seekChainRef.current.then(run, run);
      seekChainRef.current = job.catch(() => {});
      return job;
    },
    [],
  );

  const handleVideoFile = useCallback(
    async (file: File) => {
      if (busyRef.current) return;
      const extOk = /\.(mp4|webm|mov)$/i.test(file.name);
      const typeOk = ['video/mp4', 'video/webm', 'video/quicktime'].includes(file.type);
      if (!extOk && !typeOk) {
        setError('请选择 MP4、WebM 或 MOV 视频');
        return;
      }
      if (file.size > MAX_VIDEO_BYTES) {
        setError('视频不能超过 100MB');
        return;
      }
      const loadId = ++videoLoadRef.current;
      previewTokenRef.current++;
      setError('');
      setPreviewError('');
      setPreviewUrl(null);
      setVideoMeta(null);
      disposeVideo();

      const url = URL.createObjectURL(file);
      videoUrlRef.current = url;
      const video = document.createElement('video');
      video.preload = 'auto';
      video.muted = true;
      video.playsInline = true;
      videoRef.current = video;

      try {
        await new Promise<void>((resolve, reject) => {
          let settled = false;
          let timer = 0;
          let cancel = () => {};
          const cleanup = () => {
            video.onloadedmetadata = null;
            video.onerror = null;
            window.clearTimeout(timer);
            if (videoLoadCancelRef.current === cancel) {
              videoLoadCancelRef.current = null;
            }
          };
          const finish = (err?: Error) => {
            if (settled) return;
            settled = true;
            cleanup();
            if (err) reject(err);
            else resolve();
          };
          cancel = () => finish(new Error('已取消'));
          videoLoadCancelRef.current = cancel;
          timer = window.setTimeout(
            () => finish(new Error('视频读取超时，请换一个文件试试')),
            15_000,
          );
          video.onloadedmetadata = () => finish();
          video.onerror = () =>
            finish(new Error('无法读取该视频，请确认编码格式为 MP4 / WebM / MOV'));
          video.src = url;
          video.load();
        });
        if (loadId !== videoLoadRef.current || !mountedRef.current) return;
        const duration = video.duration;
        if (!Number.isFinite(duration) || duration < MAX_VIDEO_FILE_SECONDS) {
          throw new Error('视频时长太短或无法读取');
        }
        if (!video.videoWidth || !video.videoHeight) {
          throw new Error('无法读取视频尺寸');
        }
        setVideoMeta({
          width: video.videoWidth,
          height: video.videoHeight,
          duration,
          name: file.name,
          size: file.size,
        });
        setVideoStart(0);
        setVideoEnd(duration);
        setPreviewUrl(null);
      } catch (err) {
        if (loadId === videoLoadRef.current) {
          disposeVideo();
          if (mountedRef.current) {
            setVideoMeta(null);
            setPreviewUrl(null);
            setError(err instanceof Error ? err.message : '视频读取失败');
          }
        }
      }
    },
    [disposeVideo],
  );

  useEffect(() => {
    if (tab !== 'video' || !videoMeta || !videoRef.current || busy) return;
    const video = videoRef.current;
    const token = ++previewTokenRef.current;
    const timer = window.setTimeout(async () => {
      try {
        await seekVideo(video, videoStart, () => token !== previewTokenRef.current || busyRef.current);
        if (token !== previewTokenRef.current || !mountedRef.current) return;
        const width =
          videoWidth === 'original'
            ? Math.min(videoMeta.width, MAX_OUTPUT_WIDTH)
            : Number(videoWidth);
        const outW = Math.max(1, Math.round(width));
        const outH = Math.max(
          1,
          Math.round(outW * (videoMeta.height / videoMeta.width)),
        );
        const scale = Math.min(1, MAX_PREVIEW_EDGE / Math.max(outW, outH));
        const previewW = Math.max(1, Math.round(outW * scale));
        const previewH = Math.max(1, Math.round(outH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = previewW;
        canvas.height = previewH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        resetCanvas(ctx, videoBg);
        ctx.drawImage(video, 0, 0, previewW, previewH);
        const url = canvas.toDataURL(
          videoBg === 'transparent' ? 'image/png' : 'image/jpeg',
          0.85,
        );
        canvas.width = 0;
        canvas.height = 0;
        if (token !== previewTokenRef.current || !mountedRef.current) return;
        setPreviewUrl(url);
        setPreviewError('');
      } catch (err) {
        if (token === previewTokenRef.current && mountedRef.current) {
          setPreviewError(err instanceof Error ? err.message : '无法预览当前帧');
        }
      }
    }, 120);
    return () => {
      window.clearTimeout(timer);
      previewTokenRef.current++;
    };
  }, [busy, seekVideo, tab, videoBg, videoMeta, videoStart, videoWidth]);

  const estimatedFrames =
    videoMeta && videoEnd > videoStart
      ? Math.floor((videoEnd - videoStart) * fps + 1e-6) + 1
      : 0;

  const exportVideo = useCallback(async () => {
    const meta = videoMeta;
    const video = videoRef.current;
    if (!meta || !video) return;
    if (estimatedFrames > MAX_VIDEO_FRAMES) {
      setError(`当前区间约 ${estimatedFrames} 帧，超过 ${MAX_VIDEO_FRAMES} 帧上限，请降低帧率或缩短区间`);
      return;
    }
    if (estimatedFrames < 1) {
      setError('请先设置有效的起止时间');
      return;
    }
    if (!startBusy('准备读取视频…')) return;
    previewTokenRef.current++;
    let canvas: HTMLCanvasElement | null = null;
    try {
      const width =
        videoWidth === 'original'
          ? Math.min(meta.width, MAX_OUTPUT_WIDTH)
          : Number(videoWidth);
      const outW = Math.max(1, Math.round(width));
      const outH = Math.max(1, Math.round(outW * (meta.height / meta.width)));
      if (outH > 4096) {
        throw new Error('输出高度超过 4096px，请换用更小的输出宽度');
      }
      canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('当前浏览器无法创建画布');

      const encoder = GIFEncoder() as GifEncoderLike;
      const delay = Math.max(20, Math.round(1000 / fps));
      const total = estimatedFrames;
      for (let i = 0; i < total; i++) {
        if (!mountedRef.current) throw new Error('已取消');
        const time = Math.min(videoStart + i / fps, meta.duration - 0.02);
        await seekVideo(video, time);
        if (!mountedRef.current) throw new Error('已取消');
        resetCanvas(ctx, videoBg);
        ctx.drawImage(video, 0, 0, outW, outH);
        writeCanvasFrame(encoder, ctx, delay, i === 0 ? 0 : undefined);
        setProgress(((i + 1) / total) * 100);
        setProgressLabel(`正在截取第 ${i + 1} / ${total} 帧`);
        await yieldToUi();
      }
      encoder.finish();
      if (!mountedRef.current) return;
      const blob = new Blob([encoder.bytes()], { type: 'image/gif' });
      downloadBlob(blob, '视频动图.gif');
      track('使用工具', {
        工具: 'GIF 编辑器',
        动作: '导出',
        来源: '视频转 GIF',
        帧数: total,
      });
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : '视频转换失败，请重试');
      }
    } finally {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      endBusy();
    }
  }, [
    endBusy,
    estimatedFrames,
    fps,
    seekVideo,
    startBusy,
    videoBg,
    videoMeta,
    videoStart,
    videoWidth,
    yieldToUi,
  ]);

  // ─── 编辑已有 GIF ─────────────────────────────────────────────────────────
  const [gifFrames, setGifFrames] = useState<DecodedFrame[]>([]);
  const [gifSize, setGifSize] = useState<{ width: number; height: number } | null>(null);
  const [gifDelay, setGifDelay] = useState(100);
  const [gifWidth, setGifWidth] = useState<WidthChoice>('original');
  const [gifBg, setGifBg] = useState<BgMode>('white');

  const handleGifFile = useCallback(
    async (file: File) => {
      if (!startBusy('正在解析 GIF…')) return;
      try {
        if (file.size > MAX_GIF_BYTES) {
          throw new Error('GIF 文件不能超过 50MB');
        }
        const buffer = await file.arrayBuffer();
        const parsed = parseGIF(buffer);
        const rawFrames = parsed.frames.filter(
          (f) => 'image' in f,
        ) as Parameters<typeof decompressFrame>[0][];
        const width = parsed.lsd?.width ?? 0;
        const height = parsed.lsd?.height ?? 0;
        if (!width || !height) throw new Error('无法读取 GIF 尺寸');
        if (!rawFrames.length) throw new Error('这个 GIF 里没有可解析的帧');
        if (rawFrames.length > MAX_GIF_FRAMES) {
          throw new Error(`这个 GIF 有 ${rawFrames.length} 帧，超过 ${MAX_GIF_FRAMES} 帧上限`);
        }
        if (width * height * rawFrames.length > MAX_GIF_PIXELS) {
          throw new Error('GIF 总像素超过 4000 万，无法在线编辑');
        }

        setGifFrames([]);
        setGifSize(null);
        setProgressLabel('正在解码帧…');

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('当前浏览器无法创建画布');
        const patchCanvas = document.createElement('canvas');
        const patchCtx = patchCanvas.getContext('2d');
        if (!patchCtx) throw new Error('当前浏览器无法创建画布');
        const thumbCanvas = document.createElement('canvas');
        thumbCanvas.width = 72;
        thumbCanvas.height = 72;
        const thumbCtx = thumbCanvas.getContext('2d');
        if (!thumbCtx) throw new Error('当前浏览器无法创建画布');

        const frames: DecodedFrame[] = [];
        let firstDelay = 100;
        let previousDisposal = 0;
        let previousRect: { left: number; top: number; width: number; height: number } | null = null;
        let savedSnapshot: ImageData | null = null;

        for (let i = 0; i < rawFrames.length; i++) {
          if (!mountedRef.current) return;
          const frame = decompressFrame(rawFrames[i], parsed.gct, true) as
            | ParsedFrame
            | undefined;
          if (!frame) continue;
          const dims = frame.dims;
          if (!dims || dims.width <= 0 || dims.height <= 0) continue;
          if (i === 0) firstDelay = frame.delay || 100;

          if (previousDisposal === 2 && previousRect) {
            ctx.clearRect(previousRect.left, previousRect.top, previousRect.width, previousRect.height);
          } else if (previousDisposal === 3 && savedSnapshot) {
            ctx.putImageData(savedSnapshot, 0, 0);
          }

          savedSnapshot =
            frame.disposalType === 3 ? ctx.getImageData(0, 0, width, height) : null;

          patchCanvas.width = dims.width;
          patchCanvas.height = dims.height;
          patchCtx.putImageData(
            new ImageData(frame.patch, dims.width, dims.height),
            0,
            0,
          );
          ctx.drawImage(patchCanvas, dims.left, dims.top);

          const full = ctx.getImageData(0, 0, width, height);

          thumbCtx.globalCompositeOperation = 'source-over';
          thumbCtx.fillStyle = '#ffffff';
          thumbCtx.fillRect(0, 0, 72, 72);
          const scale = Math.min(72 / width, 72 / height);
          const tw = Math.max(1, width * scale);
          const th = Math.max(1, height * scale);
          thumbCtx.drawImage(canvas, (72 - tw) / 2, (72 - th) / 2, tw, th);
          const thumb = thumbCanvas.toDataURL('image/jpeg', 0.7);

          frames.push({ id: uid(), data: full, thumb });

          previousDisposal = frame.disposalType;
          previousRect = dims;

          if (i % 4 === 3) {
            setProgress(((i + 1) / rawFrames.length) * 100);
            setProgressLabel(`正在合成第 ${i + 1} / ${rawFrames.length} 帧`);
            await yieldToUi();
            if (!mountedRef.current) return;
          }
        }

        canvas.width = 0;
        canvas.height = 0;
        patchCanvas.width = 0;
        patchCanvas.height = 0;
        thumbCanvas.width = 0;
        thumbCanvas.height = 0;

        if (!frames.length) throw new Error('GIF 解码后没有任何画面');
        if (!mountedRef.current) return;
        setGifFrames(frames);
        setGifSize({ width, height });
        setGifDelay(clamp(firstDelay, 20, 2000));
        setGifWidth('original');
        setGifBg('white');
        setProgress(100);
      } catch (err) {
        if (mountedRef.current) {
          setError(err instanceof Error ? err.message : 'GIF 解析失败，请换一个文件');
        }
      } finally {
        endBusy();
      }
    },
    [endBusy, startBusy, yieldToUi],
  );

  const removeGifFrame = useCallback((id: string) => {
    setGifFrames((prev) => prev.filter((f) => f.id !== id));
  }, []);

  const moveGifFrame = useCallback((id: string, delta: number) => {
    setGifFrames((prev) => {
      const index = prev.findIndex((f) => f.id === id);
      const target = index + delta;
      if (index < 0 || target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  }, []);

  const exportGifFrames = useCallback(async () => {
    if (!gifFrames.length || !gifSize || !startBusy('准备导出…')) return;
    let canvas: HTMLCanvasElement | null = null;
    let stage: HTMLCanvasElement | null = null;
    try {
      const baseWidth =
        gifWidth === 'original'
          ? Math.min(gifSize.width, MAX_OUTPUT_WIDTH)
          : Number(gifWidth);
      const outW = Math.max(1, Math.round(baseWidth));
      const outH = Math.max(1, Math.round(outW * (gifSize.height / gifSize.width)));
      if (outH > 4096) {
        throw new Error('输出高度超过 4096px，请换用更小的输出宽度');
      }
      if (outW * outH > 16_000_000) {
        throw new Error('单帧像素过大，请选择更小的输出宽度');
      }

      canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('当前浏览器无法创建画布');

      stage = document.createElement('canvas');
      stage.width = gifSize.width;
      stage.height = gifSize.height;
      const stageCtx = stage.getContext('2d');
      if (!stageCtx) throw new Error('当前浏览器无法创建画布');

      const encoder = GIFEncoder() as GifEncoderLike;
      for (let i = 0; i < gifFrames.length; i++) {
        if (!mountedRef.current) throw new Error('已取消');
        resetCanvas(ctx, gifBg);
        stageCtx.putImageData(gifFrames[i].data, 0, 0);
        ctx.drawImage(
          stage,
          0,
          0,
          gifSize.width,
          gifSize.height,
          0,
          0,
          outW,
          outH,
        );
        writeCanvasFrame(encoder, ctx, gifDelay, i === 0 ? 0 : undefined);
        setProgress(((i + 1) / gifFrames.length) * 100);
        setProgressLabel(`正在编码第 ${i + 1} / ${gifFrames.length} 帧`);
        await yieldToUi();
      }
      encoder.finish();
      if (!mountedRef.current) return;
      const blob = new Blob([encoder.bytes()], { type: 'image/gif' });
      downloadBlob(blob, '编辑动图.gif');
      track('使用工具', {
        工具: 'GIF 编辑器',
        动作: '导出',
        来源: '编辑 GIF',
        帧数: gifFrames.length,
      });
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : '导出失败，请重试');
      }
    } finally {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      if (stage) {
        stage.width = 0;
        stage.height = 0;
      }
      endBusy();
    }
  }, [endBusy, gifBg, gifDelay, gifFrames, gifSize, gifWidth, startBusy, yieldToUi]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      previewTokenRef.current++;
      videoLoadCancelRef.current?.();
      videoLoadCancelRef.current = null;
      pendingUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      pendingUrlsRef.current.clear();
      imgFramesRef.current.forEach((frame) => {
        frame.source.width = 0;
        frame.source.height = 0;
      });
      const video = videoRef.current;
      videoRef.current = null;
      if (video) {
        video.pause();
        video.removeAttribute('src');
        video.load();
      }
      if (videoUrlRef.current) {
        URL.revokeObjectURL(videoUrlRef.current);
        videoUrlRef.current = null;
      }
    };
  }, []);

  const switchTab = (next: Tab) => {
    if (busy) return;
    setTab(next);
    setError('');
    setPreviewError('');
  };

  return (
    <main className="w-full max-w-lg mx-auto px-4 py-6 space-y-4">
      <div className="flex items-center gap-2">
        <Icon icon="lucide:clapperboard" className="size-6 text-primary" />
        <h1 className="text-xl font-bold">GIF 编辑器</h1>
      </div>

      <div
        role="group"
        aria-label="GIF 编辑模式"
        className="grid grid-cols-3 gap-1 border border-border p-1"
      >
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={tab === item.id}
            disabled={busy}
            onClick={() => switchTab(item.id)}
            className={`flex h-9 items-center justify-center gap-1 border px-1 text-xs font-semibold transition-colors duration-75 focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 ${
              tab === item.id
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <Icon icon={item.icon} className="size-3.5 shrink-0" />
            <span className="truncate">{item.label}</span>
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {previewError && (
        <p role="alert" className="text-sm text-destructive">
          {previewError}
        </p>
      )}
      {busy && <ProgressBar value={progress} label={progressLabel || '处理中…'} />}

      {tab === 'images' && (
        <Card>
          <CardContent className="pt-4">
            <fieldset
              disabled={busy}
              className="m-0 min-w-0 space-y-4 border-0 p-0"
            >
              <div className="space-y-1.5">
                <Label htmlFor="seq-files" className="text-xs">
                  添加图片
                </Label>
                <input
                  id="seq-files"
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={(e) => {
                    if (e.target.files) void addImages(e.target.files);
                    e.target.value = '';
                  }}
                  className={FILE_CLASS}
                />
                <p className="text-xs text-muted-foreground">
                  已添加 {imgFrames.length} / {MAX_IMAGES} 张，单张不超过 50MB
                </p>
              </div>

              {imgFrames.length > 0 ? (
                <ul className="max-h-96 divide-y divide-border overflow-y-auto border border-border">
                  {imgFrames.map((frame, index) => (
                    <li key={frame.id} className="flex items-center gap-2 p-2">
                      <span className="w-5 shrink-0 text-center text-xs tabular-nums text-muted-foreground">
                        {index + 1}
                      </span>
                      <img
                        src={frame.thumb}
                        alt=""
                        className="size-12 shrink-0 border border-border object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs">{frame.name}</p>
                        <p className="text-xs text-muted-foreground">{imgDelay}ms</p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          aria-label={`上移第 ${index + 1} 张`}
                          disabled={index === 0}
                          onClick={() => moveImage(frame.id, -1)}
                        >
                          <Icon icon="lucide:arrow-up" className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          aria-label={`下移第 ${index + 1} 张`}
                          disabled={index === imgFrames.length - 1}
                          onClick={() => moveImage(frame.id, 1)}
                        >
                          <Icon icon="lucide:arrow-down" className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          aria-label={`删除第 ${index + 1} 张`}
                          onClick={() => removeImage(frame.id)}
                        >
                          <Icon icon="lucide:trash-2" className="size-3.5" />
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
                  还没有图片，选择至少一张开始合成
                </p>
              )}

              <div className="grid grid-cols-2 gap-3">
                <NumberField
                  id="seq-delay"
                  label="帧延时"
                  value={imgDelay}
                  min={20}
                  max={2000}
                  step={10}
                  onChange={setImgDelay}
                  suffix={`${imgDelay}ms`}
                />
                <div className="space-y-1.5">
                  <Label htmlFor="seq-repeat" className="text-xs">
                    循环次数
                  </Label>
                  <select
                    id="seq-repeat"
                    value={imgRepeat}
                    onChange={(e) => setImgRepeat(clamp(Number(e.target.value), 0, 10))}
                    className={SELECT_CLASS}
                  >
                    <option value={0}>无限循环</option>
                    {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                      <option key={n} value={n}>
                        {n} 次
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="seq-width" className="text-xs">
                    输出宽度
                  </Label>
                  <select
                    id="seq-width"
                    value={imgWidth}
                    onChange={(e) => setImgWidth(e.target.value as WidthChoice)}
                    className={SELECT_CLASS}
                  >
                    <option value="original">原始宽度</option>
                    <option value="640">640px</option>
                    <option value="480">480px</option>
                    <option value="320">320px</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="seq-bg" className="text-xs">
                    背景
                  </Label>
                  <select
                    id="seq-bg"
                    value={imgBg}
                    onChange={(e) => setImgBg(e.target.value as BgMode)}
                    className={SELECT_CLASS}
                  >
                    <option value="white">白色</option>
                    <option value="black">黑色</option>
                    <option value="transparent">透明</option>
                  </select>
                </div>
              </div>

              <p className="text-xs text-muted-foreground">
                图片比例不一致时按比例完整放入画面并居中；原始宽度上限 {MAX_OUTPUT_WIDTH}px
              </p>

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  className="flex-1"
                  onClick={exportImages}
                  disabled={busy || imgFrames.length === 0}
                >
                  {busy ? (
                    <Spinner className="size-4" />
                  ) : (
                    <Icon icon="lucide:download" className="size-4" />
                  )}
                  {busy ? '导出中…' : '导出 GIF'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={clearImages}
                  disabled={busy || imgFrames.length === 0}
                >
                  <Icon icon="lucide:trash-2" className="size-4" />
                  清空
                </Button>
              </div>
            </fieldset>
          </CardContent>
        </Card>
      )}

      {tab === 'video' && (
        <Card>
          <CardContent className="pt-4">
            <fieldset
              disabled={busy}
              className="m-0 min-w-0 space-y-4 border-0 p-0"
            >
              <div className="space-y-1.5">
                <Label htmlFor="video-file" className="text-xs">
                  选择视频
                </Label>
                <input
                  id="video-file"
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleVideoFile(file);
                    e.target.value = '';
                  }}
                  className={FILE_CLASS}
                />
                <p className="text-xs text-muted-foreground">
                  MP4 / WebM / MOV，不超过 100MB；原始宽度上限 {MAX_OUTPUT_WIDTH}px
                </p>
              </div>

              {videoMeta ? (
                <>
                  <div className="space-y-2">
                    <div className="border border-border bg-muted/40 p-1">
                      {previewUrl ? (
                        <img
                          src={previewUrl}
                          alt="起始帧预览"
                          className="mx-auto block max-h-64 w-auto max-w-full object-contain"
                        />
                      ) : (
                        <div className="flex h-40 items-center justify-center text-xs text-muted-foreground">
                          <Spinner className="mr-2 size-3.5" />
                          正在读取起始帧…
                        </div>
                      )}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {videoMeta.name} · {videoMeta.width}×{videoMeta.height} ·{' '}
                      {videoMeta.duration.toFixed(1)} 秒 · {formatBytes(videoMeta.size)}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <NumberField
                      id="video-start"
                      label="起始时间"
                      value={Number(videoStart.toFixed(1))}
                      min={0}
                      max={Math.max(0, videoMeta.duration - 0.1)}
                      step={0.1}
                      onChange={(v) => setVideoStart(clamp(v, 0, Math.max(0, videoEnd - 0.1)))}
                      suffix={`${videoStart.toFixed(1)}s`}
                    />
                    <NumberField
                      id="video-end"
                      label="结束时间"
                      value={Number(videoEnd.toFixed(1))}
                      min={Math.min(videoMeta.duration, 0.1)}
                      max={videoMeta.duration}
                      step={0.1}
                      onChange={(v) =>
                        setVideoEnd(
                          clamp(v, Math.min(videoMeta.duration, videoStart + 0.1), videoMeta.duration),
                        )
                      }
                      suffix={`${videoEnd.toFixed(1)}s`}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <NumberField
                      id="video-fps"
                      label="帧率"
                      value={fps}
                      min={5}
                      max={20}
                      step={1}
                      onChange={setFps}
                      suffix={`${fps}fps`}
                    />
                    <div className="space-y-1.5">
                      <Label htmlFor="video-width" className="text-xs">
                        输出宽度
                      </Label>
                      <select
                        id="video-width"
                        value={videoWidth}
                        onChange={(e) => setVideoWidth(e.target.value as WidthChoice)}
                        className={SELECT_CLASS}
                      >
                        <option value="original">原始宽度</option>
                        <option value="640">640px</option>
                        <option value="480">480px</option>
                        <option value="320">320px</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="video-bg" className="text-xs">
                        背景
                      </Label>
                      <select
                        id="video-bg"
                        value={videoBg}
                        onChange={(e) => setVideoBg(e.target.value as BgMode)}
                        className={SELECT_CLASS}
                      >
                        <option value="white">白色</option>
                        <option value="black">黑色</option>
                        <option value="transparent">透明</option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">预计帧数</Label>
                      <p
                        className={`flex h-9 items-center text-sm tabular-nums ${
                          estimatedFrames > MAX_VIDEO_FRAMES
                            ? 'text-destructive'
                            : 'text-muted-foreground'
                        }`}
                      >
                        {estimatedFrames} / {MAX_VIDEO_FRAMES} 帧
                      </p>
                    </div>
                  </div>

                  {estimatedFrames > MAX_VIDEO_FRAMES && (
                    <p className="text-xs text-destructive">
                      超过 {MAX_VIDEO_FRAMES} 帧上限，请降低帧率或缩短区间
                    </p>
                  )}

                  <Button
                    type="button"
                    className="w-full"
                    onClick={exportVideo}
                    disabled={busy || estimatedFrames < 1 || estimatedFrames > MAX_VIDEO_FRAMES}
                  >
                    {busy ? (
                      <Spinner className="size-4" />
                    ) : (
                      <Icon icon="lucide:download" className="size-4" />
                    )}
                    {busy ? '转换中…' : '导出 GIF'}
                  </Button>
                </>
              ) : (
                <p className="border border-dashed border-border px-3 py-10 text-center text-sm text-muted-foreground">
                  上传视频后逐步设置起止时间与帧率
                </p>
              )}
            </fieldset>
          </CardContent>
        </Card>
      )}

      {tab === 'gif' && (
        <Card>
          <CardContent className="pt-4">
            <fieldset
              disabled={busy}
              className="m-0 min-w-0 space-y-4 border-0 p-0"
            >
              <div className="space-y-1.5">
                <Label htmlFor="gif-file" className="text-xs">
                  选择 GIF
                </Label>
                <input
                  id="gif-file"
                  type="file"
                  accept="image/gif,.gif"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleGifFile(file);
                    e.target.value = '';
                  }}
                  className={FILE_CLASS}
                />
                <p className="text-xs text-muted-foreground">
                  最多 {MAX_GIF_FRAMES} 帧、总像素不超过 4000 万，文件不超过 50MB；原始宽度上限{' '}
                  {MAX_OUTPUT_WIDTH}px
                </p>
              </div>

              {gifFrames.length > 0 && gifSize ? (
                <>
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                      {gifSize.width}×{gifSize.height} · 保留 {gifFrames.length} 帧
                    </span>
                    <span>点 × 删除，箭头调整顺序</span>
                  </div>

                  <ul className="max-h-96 divide-y divide-border overflow-y-auto border border-border">
                    {gifFrames.map((frame, index) => (
                      <li key={frame.id} className="flex items-center gap-2 p-2">
                        <span className="w-6 shrink-0 text-center text-xs tabular-nums text-muted-foreground">
                          {index + 1}
                        </span>
                        <img
                          src={frame.thumb}
                          alt={`第 ${index + 1} 帧`}
                          className="size-12 shrink-0 border border-border object-cover"
                        />
                        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                          {gifDelay}ms
                        </span>
                        <div className="flex shrink-0 gap-1">
                          <Button
                            type="button"
                            size="icon"
                            variant="outline"
                            aria-label={`上移第 ${index + 1} 帧`}
                            disabled={index === 0}
                            onClick={() => moveGifFrame(frame.id, -1)}
                          >
                            <Icon icon="lucide:arrow-up" className="size-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            variant="outline"
                            aria-label={`下移第 ${index + 1} 帧`}
                            disabled={index === gifFrames.length - 1}
                            onClick={() => moveGifFrame(frame.id, 1)}
                          >
                            <Icon icon="lucide:arrow-down" className="size-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            variant="outline"
                            aria-label={`删除第 ${index + 1} 帧`}
                            onClick={() => removeGifFrame(frame.id)}
                          >
                            <Icon icon="lucide:x" className="size-3.5" />
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>

                  <div className="grid grid-cols-2 gap-3">
                    <NumberField
                      id="gif-delay"
                      label="统一帧延时"
                      value={gifDelay}
                      min={20}
                      max={2000}
                      step={10}
                      onChange={setGifDelay}
                      suffix={`${gifDelay}ms`}
                    />
                    <div className="space-y-1.5">
                      <Label htmlFor="gif-width" className="text-xs">
                        输出宽度
                      </Label>
                      <select
                        id="gif-width"
                        value={gifWidth}
                        onChange={(e) => setGifWidth(e.target.value as WidthChoice)}
                        className={SELECT_CLASS}
                      >
                        <option value="original">原始宽度</option>
                        <option value="640">640px</option>
                        <option value="480">480px</option>
                        <option value="320">320px</option>
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="gif-bg" className="text-xs">
                      背景
                    </Label>
                    <select
                      id="gif-bg"
                      value={gifBg}
                      onChange={(e) => setGifBg(e.target.value as BgMode)}
                      className={SELECT_CLASS}
                    >
                      <option value="white">白色</option>
                      <option value="black">黑色</option>
                      <option value="transparent">透明</option>
                    </select>
                  </div>

                  <Button
                    type="button"
                    className="w-full"
                    onClick={exportGifFrames}
                    disabled={busy || gifFrames.length === 0}
                  >
                    {busy ? (
                      <Spinner className="size-4" />
                    ) : (
                      <Icon icon="lucide:download" className="size-4" />
                    )}
                    {busy ? '导出中…' : '重新导出 GIF'}
                  </Button>
                </>
              ) : (
                <p className="border border-dashed border-border px-3 py-10 text-center text-sm text-muted-foreground">
                  上传 GIF 后可删帧、调序、改延时与尺寸
                </p>
              )}
            </fieldset>
          </CardContent>
        </Card>
      )}
    </main>
  );
}
