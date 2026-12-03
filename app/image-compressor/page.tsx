'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { track } from '@/lib/track';

const MAX_FILES = 50;
const MAX_FILE_SIZE = 50 * 1024 * 1024;
const MAX_PIXELS = 16_000_000;
const MIN_WIDTH = 320;
const PRESETS = [100, 200, 500];

type Mode = 'target' | 'quality';
type FormatMode = 'keep' | 'jpeg' | 'webp';
type OutMime = 'image/jpeg' | 'image/webp' | 'image/png';
type ItemStatus = 'pending' | 'processing' | 'done' | 'error';

interface Item {
  id: string;
  file: File;
  name: string;
  src: string;
  status: ItemStatus;
  error?: string;
  blob?: Blob;
  resultUrl?: string;
  outW?: number;
  outH?: number;
  outExt?: string;
  bestEffort?: boolean;
}

interface CompressResult {
  blob: Blob;
  width: number;
  height: number;
  mime: OutMime;
  bestEffort: boolean;
}

const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);

function normalizeMime(type: string): OutMime {
  if (type === 'image/jpeg' || type === 'image/jpg') return 'image/jpeg';
  if (type === 'image/webp') return 'image/webp';
  return 'image/png';
}

function resolveMime(mode: FormatMode, original: string): OutMime {
  if (mode === 'jpeg') return 'image/jpeg';
  if (mode === 'webp') return 'image/webp';
  return normalizeMime(original);
}

function extFor(mime: OutMime): string {
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/webp') return 'webp';
  return 'png';
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码失败'));
    img.src = src;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: OutMime, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('浏览器无法编码该格式'))),
      mime,
      quality,
    );
  });
}

async function compressImage(
  file: File,
  src: string,
  options: {
    mode: Mode;
    targetBytes: number;
    quality: number;
    format: FormatMode;
    maxEdge: number | null;
  },
): Promise<CompressResult> {
  const img = await loadImage(src);
  const naturalW = img.naturalWidth || 1;
  const naturalH = img.naturalHeight || 1;
  const mime = resolveMime(options.format, file.type);

  let initialScale = 1;
  const longSide = Math.max(naturalW, naturalH);
  if (options.maxEdge && longSide > options.maxEdge) {
    initialScale = options.maxEdge / longSide;
  }
  const scaledPixels = naturalW * naturalH * initialScale * initialScale;
  if (scaledPixels > MAX_PIXELS) {
    initialScale *= Math.sqrt(MAX_PIXELS / scaledPixels);
  }

  const baseW = Math.max(1, Math.round(naturalW * initialScale));
  const baseH = Math.max(1, Math.round(naturalH * initialScale));
  const sameFormat = mime === normalizeMime(file.type);

  if (
    options.mode === 'target' &&
    initialScale >= 0.999 &&
    sameFormat &&
    file.size <= options.targetBytes
  ) {
    return { blob: file, width: baseW, height: baseH, mime, bestEffort: false };
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器不支持 Canvas');

  const render = (scale: number) => {
    const w = Math.max(1, Math.round(baseW * scale));
    const h = Math.max(1, Math.round(baseH * scale));
    canvas.width = w;
    canvas.height = h;
    ctx.clearRect(0, 0, w, h);
    if (mime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    return { w, h };
  };

  if (options.mode === 'quality') {
    const { w, h } = render(1);
    const blob = await canvasToBlob(
      canvas,
      mime,
      mime === 'image/png' ? undefined : options.quality,
    );
    if (initialScale >= 0.999 && sameFormat && blob.size >= file.size) {
      return { blob: file, width: baseW, height: baseH, mime, bestEffort: false };
    }
    return { blob, width: w, height: h, mime, bestEffort: false };
  }

  const floorW = Math.min(MIN_WIDTH, baseW);
  const scales = [1];
  let current = 1;
  for (let i = 0; i < 11; i++) {
    const nextW = Math.max(floorW, Math.round(baseW * current * 0.7));
    const nextScale = nextW / baseW;
    if (nextScale >= current - 1e-6) break;
    scales.push(nextScale);
    current = nextScale;
    if (nextW <= floorW) break;
  }

  let best: { blob: Blob; w: number; h: number; diff: number } | null = null;

  for (const scale of scales) {
    const { w, h } = render(scale);

    if (mime === 'image/png') {
      const blob = await canvasToBlob(canvas, mime);
      const diff = Math.abs(blob.size - options.targetBytes);
      if (!best || diff < best.diff) best = { blob, w, h, diff };
      if (blob.size <= options.targetBytes) {
        return { blob, width: w, height: h, mime, bestEffort: false };
      }
      continue;
    }

    const lowest = await canvasToBlob(canvas, mime, 0.3);
    if (lowest.size <= options.targetBytes) {
      // 质量在区间内大致单调，二分找仍不超过目标的最大质量
      let lo = 0.3;
      let hi = 0.95;
      let bestBlob = lowest;
      for (let i = 0; i < 6; i++) {
        const mid = (lo + hi) / 2;
        const candidate = await canvasToBlob(canvas, mime, mid);
        if (candidate.size <= options.targetBytes) {
          lo = mid;
          bestBlob = candidate;
        } else {
          hi = mid;
        }
      }
      return { blob: bestBlob, width: w, height: h, mime, bestEffort: false };
    }

    const diff = Math.abs(lowest.size - options.targetBytes);
    if (!best || diff < best.diff) best = { blob: lowest, w, h, diff };
  }

  const fallback = best!;
  return {
    blob: fallback.blob,
    width: fallback.w,
    height: fallback.h,
    mime,
    bestEffort: true,
  };
}

function SegmentButton({
  active,
  disabled,
  onClick,
  children,
}: {
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`h-8 border px-2 text-xs transition-colors duration-75 disabled:pointer-events-none disabled:opacity-50 ${
        active
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border text-muted-foreground hover:border-foreground hover:text-foreground'
      }`}
    >
      {children}
    </button>
  );
}

export default function ImageCompressorPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [mode, setMode] = useState<Mode>('target');
  const [targetKb, setTargetKb] = useState<number | 'custom'>(200);
  const [customKb, setCustomKb] = useState('300');
  const [quality, setQuality] = useState(0.8);
  const [format, setFormat] = useState<FormatMode>('keep');
  const [maxEdge, setMaxEdge] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState('');
  const urlsRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      urlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      urlsRef.current.clear();
    };
  }, []);

  const registerUrl = (url: string) => {
    urlsRef.current.add(url);
    return url;
  };

  const releaseUrl = (url?: string | null) => {
    if (!url) return;
    URL.revokeObjectURL(url);
    urlsRef.current.delete(url);
  };

  const parsedCustomKb = Number.parseFloat(customKb);
  const effectiveTargetKb =
    targetKb === 'custom'
      ? clampNumber(
          customKb.trim() !== '' && Number.isFinite(parsedCustomKb) ? parsedCustomKb : 200,
          10,
          5000,
        )
      : targetKb;

  const handleFiles = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const list = Array.from(e.target.files ?? []);
      e.target.value = '';
      if (!list.length) return;

      const remaining = Math.max(0, MAX_FILES - items.length);
      const accepted: Item[] = [];
      let tooLarge = 0;
      let overflow = 0;
      let invalid = 0;

      for (const file of list) {
        if (!file.type.startsWith('image/')) {
          invalid++;
          continue;
        }
        if (file.size > MAX_FILE_SIZE) {
          tooLarge++;
          continue;
        }
        if (accepted.length >= remaining) {
          overflow++;
          continue;
        }
        accepted.push({
          id: uid(),
          file,
          name: file.name.replace(/\.[^.]+$/, '') || '图片',
          src: registerUrl(URL.createObjectURL(file)),
          status: 'pending',
        });
      }

      if (accepted.length) {
        setItems((prev) => [...prev, ...accepted]);
        setError('');
        setProgress(null);
      }

      const messages: string[] = [];
      if (tooLarge) messages.push(`${tooLarge} 张超过 50MB 已跳过`);
      if (overflow) messages.push(`${overflow} 张超出 50 张上限已跳过`);
      if (invalid) messages.push(`${invalid} 个文件不是图片`);
      if (messages.length) setError(messages.join('，'));
    },
    [items.length],
  );

  const removeItem = (id: string) => {
    const target = items.find((item) => item.id === id);
    if (target) {
      releaseUrl(target.src);
      releaseUrl(target.resultUrl);
    }
    setItems((prev) => prev.filter((item) => item.id !== id));
    setProgress(null);
  };

  const clearAll = () => {
    items.forEach((item) => {
      releaseUrl(item.src);
      releaseUrl(item.resultUrl);
    });
    setItems([]);
    setProgress(null);
    setError('');
  };

  const runCompression = async () => {
    if (running || !items.length) return;
    const targetBytes = Math.round(effectiveTargetKb * 1024);
    const settings = {
      mode,
      targetBytes,
      quality: clampNumber(quality, 0.3, 0.95),
      format,
      maxEdge,
    };

    const snapshot = items;
    snapshot.forEach((item) => releaseUrl(item.resultUrl));

    setRunning(true);
    setError('');
    setProgress({ done: 0, total: snapshot.length });
    setItems((prev) =>
      prev.map((item) => ({
        ...item,
        status: 'pending',
        error: undefined,
        blob: undefined,
        resultUrl: undefined,
        outW: undefined,
        outH: undefined,
        outExt: undefined,
        bestEffort: undefined,
      })),
    );

    for (let i = 0; i < snapshot.length; i++) {
      if (!mountedRef.current) return;
      const item = snapshot[i];
      setItems((prev) =>
        prev.map((row) => (row.id === item.id ? { ...row, status: 'processing' } : row)),
      );

      try {
        const result = await compressImage(item.file, item.src, settings);
        if (!mountedRef.current) return;
        const resultUrl = registerUrl(URL.createObjectURL(result.blob));
        setItems((prev) =>
          prev.map((row) =>
            row.id === item.id
              ? {
                  ...row,
                  status: 'done',
                  blob: result.blob,
                  resultUrl,
                  outW: result.width,
                  outH: result.height,
                  outExt: extFor(result.mime),
                  bestEffort: result.bestEffort,
                }
              : row,
          ),
        );
      } catch (err) {
        if (!mountedRef.current) return;
        setItems((prev) =>
          prev.map((row) =>
            row.id === item.id
              ? {
                  ...row,
                  status: 'error',
                  error: err instanceof Error ? err.message : '压缩失败',
                }
              : row,
          ),
        );
      }

      setProgress({ done: i + 1, total: snapshot.length });
    }

    setRunning(false);
  };

  const modeLabel = mode === 'target' ? '指定大小' : '指定质量';
  const outputLabel = format === 'keep' ? '保持原格式' : format === 'jpeg' ? 'JPEG' : 'WebP';

  const downloadOne = (item: Item) => {
    if (!item.resultUrl || !item.outExt) return;
    const a = document.createElement('a');
    a.href = item.resultUrl;
    a.download = `${item.name}-压缩.${item.outExt}`;
    a.click();
    track('使用工具', { 工具: '图片压缩', 动作: '下载', 模式: modeLabel, 格式: item.outExt, 张数: 1 });
  };

  const downloadAll = () => {
    const done = items.filter((item) => item.status === 'done' && item.resultUrl && item.outExt);
    if (!done.length) return;
    track('使用工具', {
      工具: '图片压缩',
      动作: '下载',
      模式: modeLabel,
      格式: outputLabel,
      张数: done.length,
    });
    void (async () => {
      for (const item of done) {
        const a = document.createElement('a');
        a.href = item.resultUrl!;
        a.download = `${item.name}-压缩.${item.outExt}`;
        a.click();
        await new Promise((resolve) => setTimeout(resolve, 160));
      }
    })();
  };

  const doneItems = items.filter((item) => item.status === 'done' && item.blob);
  const originalTotal = doneItems.reduce((sum, item) => sum + item.file.size, 0);
  const outputTotal = doneItems.reduce((sum, item) => sum + (item.blob?.size ?? 0), 0);
  const savedPercent =
    originalTotal > 0 ? Math.round((1 - outputTotal / originalTotal) * 100) : 0;
  const progressPercent =
    progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  const hasNonNative = items.some(
    (item) =>
      item.file.type !== 'image/png' &&
      item.file.type !== 'image/jpeg' &&
      item.file.type !== 'image/jpg' &&
      item.file.type !== 'image/webp',
  );
  const hasPng = items.some((item) => item.file.type === 'image/png');
  const keepNote =
    format === 'keep'
      ? [
          hasNonNative ? 'GIF/BMP/AVIF 等格式无法按原格式重编码，会输出 PNG' : '',
          hasPng ? 'PNG 为无损格式，浏览器不能用质量参数压缩，只能重绘或降低分辨率，效果有限' : '',
        ]
          .filter(Boolean)
          .join('；')
      : '';

  return (
    <main className="w-full max-w-lg mx-auto px-4 py-6 space-y-4">
      <div className="flex items-center gap-2">
        <Icon icon="lucide:minimize-2" className="size-6 text-primary" />
        <h1 className="text-xl font-bold">图片压缩</h1>
      </div>

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="space-y-1.5">
            <Label htmlFor="compressor-files" className="text-xs">
              选择图片（可多选）
            </Label>
            <input
              id="compressor-files"
              type="file"
              multiple
              accept="image/*"
              disabled={running}
              onChange={handleFiles}
              className="flex h-9 w-full items-center border border-input bg-background px-1.5 text-sm file:mr-3 file:px-3 file:py-1 file:border-0 file:bg-primary file:text-primary-foreground file:text-sm file:cursor-pointer disabled:opacity-50"
            />
            <p className="text-[11px] text-muted-foreground">
              最多 50 张，单张不超过 50MB，超大图会自动降采样
            </p>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">压缩方式</Label>
            <div className="grid grid-cols-2 gap-1.5">
              <SegmentButton
                active={mode === 'target'}
                disabled={running}
                onClick={() => setMode('target')}
              >
                指定大小
              </SegmentButton>
              <SegmentButton
                active={mode === 'quality'}
                disabled={running}
                onClick={() => setMode('quality')}
              >
                指定质量
              </SegmentButton>
            </div>
          </div>

          {mode === 'target' ? (
            <div className="space-y-1.5">
              <Label className="text-xs">目标大小</Label>
              <div className="grid grid-cols-4 gap-1.5">
                {PRESETS.map((kb) => (
                  <SegmentButton
                    key={kb}
                    active={targetKb === kb}
                    disabled={running}
                    onClick={() => setTargetKb(kb)}
                  >
                    {kb}KB
                  </SegmentButton>
                ))}
                <SegmentButton
                  active={targetKb === 'custom'}
                  disabled={running}
                  onClick={() => setTargetKb('custom')}
                >
                  自定义
                </SegmentButton>
              </div>
              {targetKb === 'custom' && (
                <div className="flex items-center gap-2 pt-1">
                  <Label htmlFor="compressor-target-kb" className="text-xs shrink-0">
                    自定义
                  </Label>
                  <input
                    id="compressor-target-kb"
                    type="number"
                    min={10}
                    max={5000}
                    step={10}
                    inputMode="numeric"
                    disabled={running}
                    value={customKb}
                    onChange={(e) => setCustomKb(e.target.value)}
                    onBlur={() => {
                      const value = clampNumber(
                        customKb.trim() !== '' && Number.isFinite(parsedCustomKb) ? parsedCustomKb : 200,
                        10,
                        5000,
                      );
                      setCustomKb(String(Math.round(value)));
                    }}
                    className="h-8 w-28 border border-input bg-background px-2 text-sm focus-visible:border-foreground focus-visible:outline-none disabled:opacity-50"
                  />
                  <span className="text-xs text-muted-foreground">KB（10–5000）</span>
                </div>
              )}
              <p className="text-[11px] text-muted-foreground">
                优先降质量，仍超出时逐步降低分辨率，最窄保留 320px
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="compressor-quality" className="text-xs">
                压缩质量（{Math.round(quality * 100)}%）
              </Label>
              <input
                id="compressor-quality"
                type="range"
                min={0.3}
                max={0.95}
                step={0.01}
                disabled={running}
                value={quality}
                onChange={(e) => setQuality(clampNumber(Number(e.target.value), 0.3, 0.95))}
                className="h-2 w-full cursor-pointer appearance-none rounded-full bg-muted accent-primary disabled:opacity-50 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <Label className="text-xs">输出格式</Label>
            <div className="grid grid-cols-3 gap-1.5">
              <SegmentButton
                active={format === 'keep'}
                disabled={running}
                onClick={() => setFormat('keep')}
              >
                保持原格式
              </SegmentButton>
              <SegmentButton
                active={format === 'jpeg'}
                disabled={running}
                onClick={() => setFormat('jpeg')}
              >
                JPEG
              </SegmentButton>
              <SegmentButton
                active={format === 'webp'}
                disabled={running}
                onClick={() => setFormat('webp')}
              >
                WebP
              </SegmentButton>
            </div>
            {keepNote && (
              <p className="text-[11px] text-muted-foreground">{keepNote}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">最长边限制</Label>
            <div className="grid grid-cols-4 gap-1.5">
              {[
                { value: null, label: '原始' },
                { value: 4096, label: '4096' },
                { value: 2560, label: '2560' },
                { value: 1920, label: '1920' },
              ].map((option) => (
                <SegmentButton
                  key={option.label}
                  active={maxEdge === option.value}
                  disabled={running}
                  onClick={() => setMaxEdge(option.value)}
                >
                  {option.label}
                </SegmentButton>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <Button
              className="w-full"
              onClick={runCompression}
              disabled={!items.length || running}
            >
              {running ? (
                <Spinner className="mr-1 size-4" />
              ) : (
                <Icon icon="lucide:minimize-2" className="mr-1 size-4" />
              )}
              {running && progress
                ? `压缩中 ${progress.done}/${progress.total}`
                : items.length
                  ? `压缩 ${items.length} 张图片`
                  : '请先选择图片'}
            </Button>
            {progress && (
              <div className="space-y-1">
                <div className="h-1.5 w-full bg-muted">
                  <div
                    className="h-full bg-primary transition-[width] duration-150"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
                <p className="text-[11px] text-muted-foreground">
                  已处理 {progress.done}/{progress.total}
                </p>
              </div>
            )}
          </div>

          {error && <p className="text-xs text-destructive">{error}</p>}
        </CardContent>
      </Card>

      {items.length > 0 && (
        <Card>
          <CardContent className="space-y-3 pt-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {items.length} 张图片{doneItems.length > 0 ? `，已完成 ${doneItems.length} 张` : ''}
              </p>
              <Button
                variant="ghost"
                size="default"
                onClick={clearAll}
                disabled={running}
                className="gap-1"
              >
                <Icon icon="lucide:trash-2" className="size-3.5" />
                清空
              </Button>
            </div>

            {doneItems.length > 0 && (
              <div className="space-y-2 border border-border p-2.5">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs">
                  <span className="text-muted-foreground">总计</span>
                  <span className="font-mono">{formatBytes(originalTotal)}</span>
                  <Icon icon="lucide:arrow-right" className="size-3 text-muted-foreground" />
                  <span className="font-mono">{formatBytes(outputTotal)}</span>
                  <span
                    className={
                      savedPercent >= 0 ? 'text-primary' : 'text-muted-foreground'
                    }
                  >
                    {savedPercent >= 0 ? `省 ${savedPercent}%` : `增 ${-savedPercent}%`}
                  </span>
                </div>
                <Button variant="outline" className="w-full gap-1.5" onClick={downloadAll}>
                  <Icon icon="lucide:download" className="size-4" />
                  全部下载（{doneItems.length} 张）
                </Button>
              </div>
            )}

            <div>
              {items.map((item) => {
                const saved =
                  item.blob && item.file.size > 0
                    ? Math.round((1 - item.blob.size / item.file.size) * 100)
                    : null;
                return (
                  <div
                    key={item.id}
                    className="flex items-center gap-2 border-b border-border py-2 last:border-b-0"
                  >
                    <img
                      src={item.src}
                      alt={item.name}
                      loading="lazy"
                      className="size-12 shrink-0 border border-border object-cover"
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="truncate text-xs font-medium">{item.name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {formatBytes(item.file.size)}
                        {item.status === 'done' && item.blob
                          ? ` → ${formatBytes(item.blob.size)}`
                          : item.status === 'processing'
                            ? ' · 压缩中'
                            : item.status === 'pending'
                              ? ' · 待处理'
                              : ''}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {item.status === 'processing' && <Spinner className="size-3" />}
                        {item.status === 'done' && saved !== null && (
                          <span className="text-[11px] text-muted-foreground">
                            {saved >= 0 ? `省 ${saved}%` : `增 ${-saved}%`}
                            {item.outW && item.outH ? ` · ${item.outW}×${item.outH}` : ''}
                            {item.outExt ? ` · ${item.outExt.toUpperCase()}` : ''}
                          </span>
                        )}
                        {item.bestEffort && (
                          <span className="border border-border px-1 text-[10px] text-muted-foreground">
                            已尽力
                          </span>
                        )}
                        {item.status === 'error' && (
                          <span className="text-[11px] text-destructive">{item.error}</span>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {item.status === 'done' && (
                        <Button
                          variant="outline"
                          size="icon"
                          aria-label={`下载 ${item.name}`}
                          onClick={() => downloadOne(item)}
                        >
                          <Icon icon="lucide:download" className="size-3.5" />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`移除 ${item.name}`}
                        disabled={running}
                        onClick={() => removeItem(item.id)}
                      >
                        <Icon icon="lucide:x" className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </main>
  );
}
