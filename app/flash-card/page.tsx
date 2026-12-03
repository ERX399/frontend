'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import { Icon } from '@/components/ui/icon';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { track } from '@/lib/track';

type BgMode = 'original' | 'dark' | 'transparent';

interface LoadedImage {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  hasAlpha: boolean;
  name: string;
}

interface Sparkle {
  x: number;
  y: number;
  size: number;
  phase: number;
  cycles: number;
  hue: number;
  angle: number;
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

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_PREVIEW_EDGE = 720;
const MAX_FRAMES = 150;
const SEED = 0x9e3779b9;
const SPRITE_HUES = [185, 205, 235, 265, 295, 320, 40, 5];

const RANGE_CLASS =
  'h-2 min-w-0 flex-1 cursor-pointer appearance-none rounded-full bg-muted accent-primary [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary';
const SELECT_CLASS =
  'h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:outline-2 focus-visible:outline-ring';
const FILE_CLASS =
  'flex h-9 w-full min-w-0 items-center border border-input bg-background px-1.5 text-xs file:mr-2 file:cursor-pointer file:border-0 file:bg-primary file:px-2.5 file:py-1 file:text-xs file:text-primary-foreground';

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

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hasAlphaPixels(data: Uint8ClampedArray) {
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 255) return true;
  }
  return false;
}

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

function loadImageElement(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片读取失败，请换一个文件'));
    img.src = url;
  });
}

function createSprites() {
  const size = 64;
  return SPRITE_HUES.map((hue) => {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;
    const radius = size / 2;
    const gradient = ctx.createRadialGradient(radius, radius, 0, radius, radius, radius);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.14, `hsla(${hue},100%,82%,0.95)`);
    gradient.addColorStop(0.4, `hsla(${hue},100%,66%,0.28)`);
    gradient.addColorStop(1, `hsla(${hue},100%,60%,0)`);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillRect(size / 2 - 1.2, size * 0.16, 2.4, size * 0.68);
    ctx.fillRect(size * 0.16, size / 2 - 1.2, size * 0.68, 2.4);
    return canvas;
  });
}

function writeFrame(
  encoder: GifEncoderLike,
  ctx: CanvasRenderingContext2D,
  delay: number,
  first: boolean,
) {
  const width = ctx.canvas.width;
  const height = ctx.canvas.height;
  const { data } = ctx.getImageData(0, 0, width, height);
  const transparent = normalizeAlpha(data);
  if (!transparent) {
    const palette = quantize(data, 256) as number[][];
    const index = applyPalette(data, palette) as Uint8Array;
    encoder.writeFrame(index, width, height, {
      palette,
      delay,
      repeat: first ? 0 : undefined,
    });
    return;
  }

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
    repeat: first ? 0 : undefined,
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

function RangeField({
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
  suffix: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs">
        {label}
        <span className="text-muted-foreground"> {suffix}</span>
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

export default function FlashCardPage() {
  const [image, setImage] = useState<LoadedImage | null>(null);
  const [duration, setDuration] = useState(3.5);
  const [fps, setFps] = useState(20);
  const [intensity, setIntensity] = useState(70);
  const [density, setDensity] = useState(50);
  const [bandWidth, setBandWidth] = useState(30);
  const [bg, setBg] = useState<BgMode>('original');
  const [playing, setPlaying] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportFormat, setExportFormat] = useState<'gif' | 'png' | null>(null);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ label: string; size: number } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const spriteRef = useRef<HTMLCanvasElement[] | null>(null);
  const exportingRef = useRef(false);
  const mountedRef = useRef(true);
  const elapsedRef = useRef(0);
  const imageRef = useRef<LoadedImage | null>(null);
  const uploadTokenRef = useRef(0);

  const getSprites = useCallback(() => {
    if (!spriteRef.current) spriteRef.current = createSprites();
    return spriteRef.current;
  }, []);

  const particles = useMemo<Sparkle[]>(() => {
    if (!image) return [];
    const rand = mulberry32(SEED);
    const count = clamp(
      Math.round(((image.width * image.height) / (720 * 720)) * 130 * (density / 100)),
      0,
      240,
    );
    return Array.from({ length: count }, () => ({
      x: rand(),
      y: rand(),
      size: 0.45 + rand() * 1.35,
      phase: rand(),
      cycles: 1 + Math.floor(rand() * 2),
      hue: Math.floor(rand() * SPRITE_HUES.length),
      angle: rand() * Math.PI,
    }));
  }, [density, image]);

  const renderFrame = useCallback(
    (ctx: CanvasRenderingContext2D, t: number) => {
      const width = ctx.canvas.width;
      const height = ctx.canvas.height;
      if (!width || !height) return;
      const source = image?.canvas;

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(0, 0, width, height);

      if (bg !== 'transparent' && source) {
        ctx.drawImage(source, 0, 0, width, height);
        if (bg === 'dark') {
          ctx.save();
          ctx.globalCompositeOperation = image.hasAlpha ? 'source-atop' : 'source-over';
          ctx.fillStyle = 'rgba(0,0,0,0.5)';
          ctx.fillRect(0, 0, width, height);
          ctx.restore();
        }
      }

      const span = duration > 0 ? duration : 1;
      const progress = (((t % span) + span) % span) / span;
      const strength = intensity / 100;

      if (strength > 0) {
        const diagonal = Math.hypot(width, height);
        const band = Math.max(6, (width * bandWidth) / 100);
        const center = -diagonal / 2 - band + progress * (diagonal + band * 2);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.translate(width / 2, height / 2);
        ctx.rotate(-0.38);
        const gradient = ctx.createLinearGradient(
          center - band / 2,
          0,
          center + band / 2,
          0,
        );
        gradient.addColorStop(0, 'rgba(255,255,255,0)');
        gradient.addColorStop(0.16, `rgba(96,236,255,${0.5 * strength})`);
        gradient.addColorStop(0.32, `rgba(255,96,220,${0.55 * strength})`);
        gradient.addColorStop(0.47, `rgba(255,255,255,${0.95 * strength})`);
        gradient.addColorStop(0.6, `rgba(255,214,120,${0.55 * strength})`);
        gradient.addColorStop(0.78, `rgba(120,255,210,${0.32 * strength})`);
        gradient.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = gradient;
        ctx.fillRect(-diagonal / 2, -diagonal / 2, diagonal, diagonal);
        ctx.restore();
      }

      if (particles.length) {
        const sprites = getSprites();
        const scale = Math.max(width, height) / MAX_PREVIEW_EDGE;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const sparkle of particles) {
          const phase =
            ((t / span) * sparkle.cycles + sparkle.phase) % 1;
          const twinkle = Math.pow(0.5 + 0.5 * Math.sin(phase * Math.PI * 2), 2.2);
          if (twinkle < 0.02) continue;
          const size =
            (7 + sparkle.size * 13) * scale * (0.72 + twinkle * 0.45);
          const sprite = sprites[sparkle.hue];
          if (!sprite) continue;
          ctx.save();
          ctx.translate(sparkle.x * width, sparkle.y * height);
          ctx.rotate(sparkle.angle);
          ctx.globalAlpha = twinkle * 0.95;
          ctx.drawImage(sprite, -size / 2, -size / 2, size, size);
          ctx.restore();
        }
        ctx.restore();
      }
    },
    [bandWidth, bg, density, duration, getSprites, image, intensity, particles],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !image) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.width = image.width;
    canvas.height = image.height;
    renderFrame(ctx, elapsedRef.current);

    if (!playing || exporting) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const delta = Math.min(0.25, (now - last) / 1000);
      last = now;
      elapsedRef.current = (elapsedRef.current + delta) % duration;
      renderFrame(ctx, elapsedRef.current);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [duration, exporting, image, playing, renderFrame]);

  const handleFile = useCallback(async (file: File) => {
    if (exportingRef.current) return;
    const typeOk = ['image/png', 'image/jpeg', 'image/webp'].includes(file.type);
    const extOk = /\.(png|jpe?g|webp)$/i.test(file.name);
    if (!typeOk && !extOk) {
      setError('请选择 PNG、JPG 或 WebP 图片');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError('图片不能超过 20MB');
      return;
    }
    setError('');
    setResult(null);
    const token = ++uploadTokenRef.current;
    const url = URL.createObjectURL(file);
    try {
      const img = await loadImageElement(url);
      if (!mountedRef.current || token !== uploadTokenRef.current) return;
      const naturalWidth = img.naturalWidth;
      const naturalHeight = img.naturalHeight;
      if (!naturalWidth || !naturalHeight) throw new Error('无法读取图片尺寸');
      const scale = Math.min(1, MAX_PREVIEW_EDGE / Math.max(naturalWidth, naturalHeight));
      const width = Math.max(1, Math.round(naturalWidth * scale));
      const height = Math.max(1, Math.round(naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('当前浏览器无法创建画布');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, width, height);
      const hasAlpha = hasAlphaPixels(ctx.getImageData(0, 0, width, height).data);

      const previous = imageRef.current;
      const next: LoadedImage = { canvas, width, height, hasAlpha, name: file.name };
      imageRef.current = next;
      setImage(next);
      if (previous) {
        previous.canvas.width = 0;
        previous.canvas.height = 0;
      }
      elapsedRef.current = 0;
      setPlaying(true);
      setResult(null);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : '图片读取失败');
      }
    } finally {
      URL.revokeObjectURL(url);
    }
  }, []);

  const totalFrames = clamp(Math.round(duration * fps), 1, MAX_FRAMES);
  const clipped = Math.round(duration * fps) > MAX_FRAMES;

  const exportGif = useCallback(async () => {
    if (!image || exportingRef.current) return;
    exportingRef.current = true;
    setExporting(true);
    setExportFormat('gif');
    setProgress(0);
    setProgressLabel('准备渲染…');
    setError('');
    setResult(null);
    let canvas: HTMLCanvasElement | null = null;
    try {
      const frames = clamp(Math.round(duration * fps), 1, MAX_FRAMES);
      const delay = Math.max(20, Math.round((duration * 1000) / frames));
      canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('当前浏览器无法创建画布');
      const encoder = GIFEncoder() as GifEncoderLike;
      for (let i = 0; i < frames; i++) {
        if (!mountedRef.current) throw new Error('已取消');
        renderFrame(ctx, (i / frames) * duration);
        writeFrame(encoder, ctx, delay, i === 0);
        setProgress(((i + 1) / frames) * 100);
        setProgressLabel(`正在编码第 ${i + 1} / ${frames} 帧`);
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      }
      encoder.finish();
      if (!mountedRef.current) return;
      const bytes = encoder.bytes();
      const blob = new Blob([bytes], { type: 'image/gif' });
      downloadBlob(blob, '流光闪卡.gif');
      setResult({ label: `GIF · ${frames} 帧`, size: blob.size });
      track('使用工具', {
        工具: '流光闪卡',
        动作: '导出',
        格式: 'GIF',
        帧数: frames,
      });
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'GIF 导出失败，请重试');
      }
    } finally {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      exportingRef.current = false;
      if (mountedRef.current) {
        setExporting(false);
        setExportFormat(null);
        setProgress(0);
        setProgressLabel('');
      }
    }
  }, [bg, duration, fps, image, renderFrame]);

  const exportPng = useCallback(async () => {
    if (!image || exportingRef.current) return;
    exportingRef.current = true;
    setExporting(true);
    setExportFormat('png');
    setProgress(0);
    setProgressLabel('正在渲染静帧…');
    setError('');
    setResult(null);
    let canvas: HTMLCanvasElement | null = null;
    try {
      canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('当前浏览器无法创建画布');
      renderFrame(ctx, elapsedRef.current);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas!.toBlob((value) => {
          if (value) resolve(value);
          else reject(new Error('PNG 生成失败'));
        }, 'image/png');
      });
      if (!mountedRef.current) return;
      downloadBlob(blob, '流光闪卡.png');
      setResult({ label: 'PNG 静帧', size: blob.size });
      track('使用工具', { 工具: '流光闪卡', 动作: '导出', 格式: 'PNG' });
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'PNG 导出失败，请重试');
      }
    } finally {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      exportingRef.current = false;
      if (mountedRef.current) {
        setExporting(false);
        setExportFormat(null);
        setProgress(0);
        setProgressLabel('');
      }
    }
  }, [image, renderFrame]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (imageRef.current) {
        imageRef.current.canvas.width = 0;
        imageRef.current.canvas.height = 0;
      }
      if (spriteRef.current) {
        spriteRef.current.forEach((sprite) => {
          sprite.width = 0;
          sprite.height = 0;
        });
        spriteRef.current = null;
      }
    };
  }, []);

  return (
    <main className="w-full max-w-lg mx-auto px-4 py-6 space-y-4">
      <div className="flex items-center gap-2">
        <Icon icon="lucide:sparkles" className="size-6 text-primary" />
        <h1 className="text-xl font-bold">流光闪卡</h1>
      </div>

      <Card>
        <CardContent className="space-y-4 pt-4">
          <fieldset disabled={exporting} className="m-0 min-w-0 space-y-4 border-0 p-0">
            <div className="space-y-1.5">
              <Label htmlFor="flash-file" className="text-xs">
                上传图片
              </Label>
              <input
                id="flash-file"
                type="file"
                accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFile(file);
                  e.target.value = '';
                }}
                className={FILE_CLASS}
              />
              <p className="text-xs text-muted-foreground">
                PNG / JPG / WebP，不超过 20MB，最长边自动缩到 {MAX_PREVIEW_EDGE}px
              </p>
            </div>
          </fieldset>

          {image ? (
            <div className="flex justify-center border border-border bg-muted/40 p-2">
              <canvas
                ref={canvasRef}
                width={image.width}
                height={image.height}
                aria-label="流光闪卡实时预览"
                className="block h-auto max-h-[60vh] w-auto max-w-full"
              />
            </div>
          ) : (
            <div className="flex aspect-video items-center justify-center border border-dashed border-border px-4 text-center text-sm text-muted-foreground">
              上传图片后在这里预览流光与星尘效果
            </div>
          )}

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {exporting && <ProgressBar value={progress} label={progressLabel || '处理中…'} />}
          {result && (
            <p className="text-xs text-muted-foreground" aria-live="polite">
              已导出 {result.label}，文件大小 {formatBytes(result.size)}
            </p>
          )}

          <fieldset disabled={exporting} className="m-0 min-w-0 space-y-4 border-0 p-0">
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setPlaying((value) => !value)}
                disabled={!image}
                className="gap-1.5"
              >
                <Icon
                  icon={playing ? 'lucide:pause' : 'lucide:play'}
                  className="size-4"
                />
                {playing ? '暂停' : '播放'}
              </Button>
              <span className="text-xs text-muted-foreground">
                {duration.toFixed(1)} 秒循环 · 共 {totalFrames} 帧
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <RangeField
                id="flash-duration"
                label="时长"
                value={duration}
                min={2}
                max={6}
                step={0.1}
                onChange={setDuration}
                suffix={`${duration.toFixed(1)}s`}
              />
              <RangeField
                id="flash-fps"
                label="帧率"
                value={fps}
                min={10}
                max={24}
                step={1}
                onChange={setFps}
                suffix={`${fps}fps`}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <RangeField
                id="flash-intensity"
                label="流光强度"
                value={intensity}
                min={0}
                max={100}
                step={1}
                onChange={setIntensity}
                suffix={`${intensity}%`}
              />
              <RangeField
                id="flash-density"
                label="星尘密度"
                value={density}
                min={0}
                max={100}
                step={1}
                onChange={setDensity}
                suffix={`${density}%`}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <RangeField
                id="flash-band"
                label="光带宽度"
                value={bandWidth}
                min={10}
                max={50}
                step={1}
                onChange={setBandWidth}
                suffix={`${bandWidth}%`}
              />
              <div className="space-y-1.5">
                <Label htmlFor="flash-bg" className="text-xs">
                  背景
                </Label>
                <select
                  id="flash-bg"
                  value={bg}
                  onChange={(e) => setBg(e.target.value as BgMode)}
                  className={SELECT_CLASS}
                >
                  <option value="original">原图</option>
                  <option value="dark">暗化</option>
                  <option value="transparent">透明</option>
                </select>
              </div>
            </div>

            {clipped && (
              <p className="text-xs text-destructive">
                当前参数超过 {MAX_FRAMES} 帧，已自动限制到 {MAX_FRAMES} 帧
              </p>
            )}
            {bg === 'transparent' && (
              <p className="text-xs text-muted-foreground">
                透明背景只输出流光与星尘，方便叠加到别的画面上
              </p>
            )}

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                className="min-w-0 flex-1"
                onClick={exportGif}
                disabled={exporting || !image || !imageRef.current}
              >
                {exporting && exportFormat === 'gif' ? (
                  <Spinner className="size-4" />
                ) : (
                  <Icon icon="lucide:download" className="size-4" />
                )}
                {exporting && exportFormat === 'gif' ? '导出中…' : '导出 GIF'}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={exportPng}
                disabled={exporting || !image}
              >
                {exporting && exportFormat === 'png' ? (
                  <Spinner className="size-4" />
                ) : (
                  <Icon icon="lucide:image-down" className="size-4" />
                )}
                {exporting && exportFormat === 'png' ? '导出中…' : '导出 PNG'}
              </Button>
            </div>
          </fieldset>
        </CardContent>
      </Card>
    </main>
  );
}
