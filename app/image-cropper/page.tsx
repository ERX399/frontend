'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { track } from '@/lib/track';

const MIN_CROP = 10;
const MAX_FILE = 50 * 1024 * 1024;

type HandleMode = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
type Format = 'png' | 'jpeg' | 'webp';
type RatioKey = 'free' | '1:1' | '4:3' | '16:9' | '3:2' | '9:16' | 'circle';

interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface DragState {
  mode: HandleMode;
  originX: number;
  originY: number;
  start: Crop;
  ratio: number | null;
}

const RATIO_OPTIONS: { key: RatioKey; label: string; ratio: number | null }[] = [
  { key: 'free', label: '自由', ratio: null },
  { key: '1:1', label: '1:1', ratio: 1 },
  { key: '4:3', label: '4:3', ratio: 4 / 3 },
  { key: '16:9', label: '16:9', ratio: 16 / 9 },
  { key: '3:2', label: '3:2', ratio: 3 / 2 },
  { key: '9:16', label: '9:16', ratio: 9 / 16 },
  { key: 'circle', label: '圆形头像', ratio: 1 },
];

const FORMAT_OPTIONS: { key: Format; label: string; ext: string; mime: string }[] = [
  { key: 'png', label: 'PNG', ext: 'png', mime: 'image/png' },
  { key: 'jpeg', label: 'JPEG', ext: 'jpg', mime: 'image/jpeg' },
  { key: 'webp', label: 'WebP', ext: 'webp', mime: 'image/webp' },
];

const HANDLES: { mode: HandleMode; left: string; top: string; cursor: string }[] = [
  { mode: 'nw', left: '0%', top: '0%', cursor: 'cursor-nwse-resize' },
  { mode: 'n', left: '50%', top: '0%', cursor: 'cursor-ns-resize' },
  { mode: 'ne', left: '100%', top: '0%', cursor: 'cursor-nesw-resize' },
  { mode: 'e', left: '100%', top: '50%', cursor: 'cursor-ew-resize' },
  { mode: 'se', left: '100%', top: '100%', cursor: 'cursor-nwse-resize' },
  { mode: 's', left: '50%', top: '100%', cursor: 'cursor-ns-resize' },
  { mode: 'sw', left: '0%', top: '100%', cursor: 'cursor-nesw-resize' },
  { mode: 'w', left: '0%', top: '50%', cursor: 'cursor-ew-resize' },
];

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

const fitCrop = (width: number, height: number, ratio: number | null): Crop => {
  if (!ratio) return { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
  let w = Math.min(width, height * ratio);
  let h = w / ratio;
  if (h > height) {
    h = height;
    w = h * ratio;
  }
  return { x: (width - w) / 2 / width, y: (height - h) / 2 / height, w: w / width, h: h / height };
};

const resizeCrop = (
  mode: HandleMode,
  start: Crop,
  dx: number,
  dy: number,
  boundW: number,
  boundH: number,
  ratio: number | null,
): Crop => {
  if (!ratio) {
    let left = start.x;
    let top = start.y;
    let right = start.x + start.w;
    let bottom = start.y + start.h;
    if (mode.includes('w')) left = clamp(start.x + dx, 0, right - MIN_CROP);
    if (mode.includes('e')) right = clamp(start.x + start.w + dx, left + MIN_CROP, boundW);
    if (mode.includes('n')) top = clamp(start.y + dy, 0, bottom - MIN_CROP);
    if (mode.includes('s')) bottom = clamp(start.y + start.h + dy, top + MIN_CROP, boundH);
    return { x: left, y: top, w: right - left, h: bottom - top };
  }

  const dirX = mode.includes('e') ? 1 : mode.includes('w') ? -1 : 0;
  const dirY = mode.includes('s') ? 1 : mode.includes('n') ? -1 : 0;
  const anchorX = dirX > 0 ? start.x : dirX < 0 ? start.x + start.w : start.x + start.w / 2;
  const anchorY = dirY > 0 ? start.y : dirY < 0 ? start.y + start.h : start.y + start.h / 2;

  let w = dirX ? dirX * (start.x + (dirX > 0 ? start.w : 0) + dx - anchorX) : 0;
  let h = dirY ? dirY * (start.y + (dirY > 0 ? start.h : 0) + dy - anchorY) : 0;

  if (dirX && dirY) {
    w = Math.max(w, h * ratio);
    h = w / ratio;
  } else if (dirX) {
    h = w / ratio;
  } else {
    w = h * ratio;
  }

  const maxW =
    dirX > 0 ? boundW - anchorX : dirX < 0 ? anchorX : 2 * Math.min(anchorX, boundW - anchorX);
  const maxH =
    dirY > 0 ? boundH - anchorY : dirY < 0 ? anchorY : 2 * Math.min(anchorY, boundH - anchorY);
  const capW = Math.max(0, Math.min(maxW, maxH * ratio));
  const floorW = Math.min(Math.max(MIN_CROP, MIN_CROP * ratio), capW);
  w = clamp(w, floorW, capW);
  h = w / ratio;

  const x = dirX > 0 ? anchorX : dirX < 0 ? anchorX - w : anchorX - w / 2;
  const y = dirY > 0 ? anchorY : dirY < 0 ? anchorY - h : anchorY - h / 2;
  return {
    x: clamp(x, 0, Math.max(0, boundW - w)),
    y: clamp(y, 0, Math.max(0, boundH - h)),
    w,
    h,
  };
};

export default function ImageCropperPage() {
  const [src, setSrc] = useState<string | null>(null);
  const [natural, setNatural] = useState({ w: 0, h: 0 });
  const [rot, setRot] = useState(0);
  const [crop, setCrop] = useState<Crop | null>(null);
  const [ratioKey, setRatioKey] = useState<RatioKey>('free');
  const [containerW, setContainerW] = useState(0);
  const [format, setFormat] = useState<Format>('png');
  const [quality, setQuality] = useState(0.92);
  const [baseName, setBaseName] = useState('图片');
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const imgRef = useRef<HTMLImageElement | null>(null);
  const urlRef = useRef<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const loadIdRef = useRef(0);
  const aliveRef = useRef(true);

  const ratio = RATIO_OPTIONS.find((o) => o.key === ratioKey)?.ratio ?? null;
  const isCircle = ratioKey === 'circle';
  const rotatedW = rot % 180 === 0 ? natural.w : natural.h;
  const rotatedH = rot % 180 === 0 ? natural.h : natural.w;
  const scale = rotatedW > 0 && containerW > 0 ? containerW / rotatedW : 0;
  const dispW = rotatedW * scale;
  const dispH = rotatedH * scale;
  const cropLeft = crop && rotatedW > 0 ? clamp(Math.round(crop.x * rotatedW), 0, rotatedW - 1) : 0;
  const cropRight =
    crop && rotatedW > 0 ? clamp(Math.round((crop.x + crop.w) * rotatedW), cropLeft + 1, rotatedW) : 0;
  const cropTop = crop && rotatedH > 0 ? clamp(Math.round(crop.y * rotatedH), 0, rotatedH - 1) : 0;
  const cropBottom =
    crop && rotatedH > 0 ? clamp(Math.round((crop.y + crop.h) * rotatedH), cropTop + 1, rotatedH) : 0;
  const outW = crop ? cropRight - cropLeft : 0;
  const outH = crop ? cropBottom - cropTop : 0;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = (width: number) => {
      if (width > 0) setContainerW(Math.floor(width));
    };
    measure(el.clientWidth);
    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      measure(width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [src]);

  const handleFile = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        setError('请选择图片文件');
        return;
      }
      if (file.size > MAX_FILE) {
        setError('图片不能超过 50MB');
        return;
      }
      setError('');
      const loadId = ++loadIdRef.current;
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        if (!aliveRef.current || loadId !== loadIdRef.current) {
          URL.revokeObjectURL(url);
          return;
        }
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = url;
        imgRef.current = img;
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        setNatural({ w, h });
        setRot(0);
        setSrc(url);
        setBaseName(file.name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '-') || '图片');
        const preset = RATIO_OPTIONS.find((o) => o.key === ratioKey)?.ratio ?? null;
        setCrop(fitCrop(w, h, preset));
        dragRef.current = null;
        setDragging(false);
        track('使用工具', { 工具: '图片裁切', 动作: '上传' });
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        if (loadId === loadIdRef.current) setError('图片解码失败，请换一张试试');
      };
      img.src = url;
    },
    [ratioKey],
  );

  const resetAll = useCallback(() => {
    loadIdRef.current += 1;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    imgRef.current = null;
    dragRef.current = null;
    setSrc(null);
    setNatural({ w: 0, h: 0 });
    setRot(0);
    setCrop(null);
    setRatioKey('free');
    setError('');
    setContainerW(0);
  }, []);

  const resetCrop = useCallback(() => {
    if (!natural.w || !natural.h) return;
    setCrop(fitCrop(rotatedW, rotatedH, ratio));
  }, [natural.w, natural.h, rotatedW, rotatedH, ratio]);

  const chooseRatio = (key: RatioKey) => {
    const opt = RATIO_OPTIONS.find((o) => o.key === key);
    setRatioKey(key);
    const r = opt?.ratio ?? null;
    if (!r || !crop || !dispW || !dispH) return;
    const cx = (crop.x + crop.w / 2) * dispW;
    const cy = (crop.y + crop.h / 2) * dispH;
    const w = Math.min(dispW, dispH * r);
    const h = w / r;
    const x = clamp(cx - w / 2, 0, dispW - w);
    const y = clamp(cy - h / 2, 0, dispH - h);
    setCrop({ x: x / dispW, y: y / dispH, w: w / dispW, h: h / dispH });
  };

  const rotate90 = () => {
    const nextRot = (rot + 90) % 360;
    if (!crop) {
      setRot(nextRot);
      return;
    }
    const newRotW = nextRot % 180 === 0 ? natural.w : natural.h;
    const newRotH = nextRot % 180 === 0 ? natural.h : natural.w;
    // 顺时针旋转 90°：归一化坐标按 (1-y, x) 映射，宽高互换
    let next: Crop = { x: 1 - (crop.y + crop.h), y: crop.x, w: crop.h, h: crop.w };
    if (ratio) {
      const pxW = next.w * newRotW;
      const pxH = next.h * newRotH;
      let w = Math.min(pxW, pxH * ratio, newRotW, newRotH * ratio);
      const newScale = containerW > 0 ? containerW / newRotW : 0;
      if (newScale > 0) {
        const minW = (MIN_CROP / newScale) * Math.max(1, ratio);
        w = Math.max(w, Math.min(minW, newRotW, newRotH * ratio));
      }
      const h = w / ratio;
      const cx = (next.x + next.w / 2) * newRotW;
      const cy = (next.y + next.h / 2) * newRotH;
      const x = clamp(cx - w / 2, 0, newRotW - w);
      const y = clamp(cy - h / 2, 0, newRotH - h);
      next = { x: x / newRotW, y: y / newRotH, w: w / newRotW, h: h / newRotH };
    }
    setCrop(next);
    setRot(nextRot);
  };

  const onStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!crop || !stageRef.current || dragRef.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as HTMLElement;
    const handleEl = target.closest('[data-handle]') as HTMLElement | null;
    const boxEl = target.closest('[data-crop-box]');
    const mode = (handleEl?.dataset.handle ?? (boxEl ? 'move' : null)) as HandleMode | null;
    if (!mode) return;
    e.preventDefault();
    stageRef.current.setPointerCapture(e.pointerId);
    dragRef.current = {
      mode,
      originX: e.clientX,
      originY: e.clientY,
      start: { x: crop.x * dispW, y: crop.y * dispH, w: crop.w * dispW, h: crop.h * dispH },
      ratio,
    };
    setDragging(true);
  };

  const onStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    e.preventDefault();
    const dx = e.clientX - drag.originX;
    const dy = e.clientY - drag.originY;
    let next: Crop;
    if (drag.mode === 'move') {
      const x = clamp(drag.start.x + dx, 0, dispW - drag.start.w);
      const y = clamp(drag.start.y + dy, 0, dispH - drag.start.h);
      next = { x, y, w: drag.start.w, h: drag.start.h };
    } else {
      next = resizeCrop(drag.mode, drag.start, dx, dy, dispW, dispH, drag.ratio);
    }
    setCrop({ x: next.x / dispW, y: next.y / dispH, w: next.w / dispW, h: next.h / dispH });
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragging(false);
    if (stageRef.current?.hasPointerCapture(e.pointerId)) {
      stageRef.current.releasePointerCapture(e.pointerId);
    }
  };

  const onCropKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!crop) return;
    const step = e.shiftKey ? 10 : 1;
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowUp') dy = -step;
    else if (e.key === 'ArrowDown') dy = step;
    if (!dx && !dy) return;
    e.preventDefault();
    const w = crop.w * dispW;
    const h = crop.h * dispH;
    const x = clamp(crop.x * dispW + dx, 0, dispW - w);
    const y = clamp(crop.y * dispH + dy, 0, dispH - h);
    setCrop({ x: x / dispW, y: y / dispH, w: crop.w, h: crop.h });
  };

  const exportImage = async () => {
    const img = imgRef.current;
    if (!img || !crop || !rotatedW || !rotatedH) return;
    const fmt = FORMAT_OPTIONS.find((f) => f.key === format)!;
    setBusy(true);
    setError('');
    try {
      const sx = cropLeft;
      const sy = cropTop;
      const sw = outW;
      const sh = outH;

      const canvas = document.createElement('canvas');
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('canvas');

      if (format === 'jpeg') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, sw, sh);
      }
      ctx.save();
      if (isCircle) {
        ctx.beginPath();
        ctx.arc(sw / 2, sh / 2, Math.min(sw, sh) / 2, 0, Math.PI * 2);
        ctx.clip();
      }
      // 离屏画布按原图分辨率旋转，再平移到裁切区域，预览缩放不参与导出
      ctx.translate(-sx, -sy);
      ctx.translate(rotatedW / 2, rotatedH / 2);
      ctx.rotate((rot * Math.PI) / 180);
      ctx.drawImage(img, -natural.w / 2, -natural.h / 2);
      ctx.restore();

      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, fmt.mime, format === 'png' ? undefined : quality);
      });
      if (!blob) {
        setError('导出失败，当前浏览器可能不支持该格式');
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${baseName}-裁切.${fmt.ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      track('使用工具', { 工具: '图片裁切', 动作: '导出', 格式: fmt.ext });
    } catch {
      setError('导出失败，请重试');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="w-full max-w-lg mx-auto px-4 py-6 space-y-4">
      <div className="flex items-center gap-2">
        <Icon icon="lucide:crop" className="size-6 text-primary" />
        <h1 className="text-xl font-bold">图片裁切</h1>
      </div>

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1 space-y-1.5">
              <Label htmlFor="crop-file" className="text-xs">
                选择图片
              </Label>
              <input
                id="crop-file"
                type="file"
                accept="image/*"
                onChange={handleFile}
                className="flex h-9 w-full items-center border border-input bg-background px-1.5 text-sm file:mr-3 file:cursor-pointer file:border-0 file:bg-primary file:px-3 file:py-1 file:text-sm file:text-primary-foreground"
              />
            </div>
            <Button variant="outline" size="icon-lg" onClick={resetAll} aria-label="清空图片">
              <Icon icon="lucide:rotate-ccw" className="size-4" />
            </Button>
          </div>

          {error && <p className="text-xs text-destructive">{error}</p>}

          <div className="space-y-1.5">
            <Label className="text-xs">裁切比例</Label>
            <div role="group" aria-label="裁切比例" className="grid grid-cols-4 gap-1.5">
              {RATIO_OPTIONS.map((opt) => (
                <Button
                  key={opt.key}
                  type="button"
                  variant={ratioKey === opt.key ? 'default' : 'outline'}
                  aria-pressed={ratioKey === opt.key}
                  onClick={() => chooseRatio(opt.key)}
                  className="px-1 text-xs"
                >
                  {opt.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={rotate90} disabled={!src} className="gap-1.5">
              <Icon icon="lucide:rotate-cw" className="size-4" />
              旋转 90°
            </Button>
            <Button variant="outline" onClick={resetCrop} disabled={!src} className="gap-1.5">
              <Icon icon="lucide:refresh-ccw" className="size-4" />
              重置裁切框
            </Button>
          </div>
        </CardContent>
      </Card>

      {!src || !crop ? (
        <Card>
          <CardContent className="pt-6">
            <label
              htmlFor="crop-file"
              className="flex cursor-pointer flex-col items-center justify-center gap-2 border border-dashed border-border py-14 text-muted-foreground transition-colors duration-75 hover:border-foreground"
            >
              <Icon icon="lucide:image" className="size-8" />
              <span className="text-sm">上传一张图片开始裁切</span>
              <span className="text-xs">所有处理都在本地浏览器完成</span>
            </label>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="space-y-3 pt-6">
            <div ref={wrapRef} className="w-full">
              {containerW > 0 && (
                <div
                  ref={stageRef}
                  onPointerDown={onStagePointerDown}
                  onPointerMove={onStagePointerMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  onLostPointerCapture={endDrag}
                  className="relative select-none overflow-hidden bg-muted/30 ring-1 ring-border ring-inset"
                  style={{ width: dispW, height: dispH, touchAction: 'pan-y' }}
                >
                  <img
                    src={src}
                    alt="待裁切图片"
                    draggable={false}
                    className="absolute left-1/2 top-1/2 max-w-none select-none"
                    style={{
                      width: rot % 180 === 0 ? dispW : dispH,
                      height: rot % 180 === 0 ? dispH : dispW,
                      transform: `translate(-50%, -50%) rotate(${rot}deg)`,
                    }}
                  />
                  <div
                    data-crop-box
                    role="group"
                    tabIndex={0}
                    aria-label="裁切框，可用方向键移动，按住 Shift 加速"
                    onKeyDown={onCropKeyDown}
                    className={`absolute z-10 cursor-move touch-none outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring ${
                      isCircle ? 'rounded-full' : ''
                    } ${dragging ? 'bg-primary/10' : ''}`}
                    style={{
                      left: crop.x * dispW,
                      top: crop.y * dispH,
                      width: crop.w * dispW,
                      height: crop.h * dispH,
                      border: '2px solid var(--primary)',
                      boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.45)',
                    }}
                  >
                    {!isCircle && (
                      <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3 opacity-60">
                        {Array.from({ length: 9 }).map((_, i) => (
                          <div key={i} className="border border-white/40" />
                        ))}
                      </div>
                    )}
                    {HANDLES.map((h) => (
                      <div
                        key={h.mode}
                        data-handle={h.mode}
                        aria-hidden="true"
                        className={`absolute z-20 flex size-6 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center ${h.cursor}`}
                        style={{ left: h.left, top: h.top }}
                      >
                        <span className="block size-2.5 border border-primary bg-background" />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>显示缩放 {Math.round(scale * 100)}%</span>
              <span>
                输出 {outW} × {outH} px
              </span>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">导出格式</Label>
              <div role="group" aria-label="导出格式" className="grid grid-cols-3 gap-1.5">
                {FORMAT_OPTIONS.map((f) => (
                  <Button
                    key={f.key}
                    type="button"
                    variant={format === f.key ? 'default' : 'outline'}
                    aria-pressed={format === f.key}
                    onClick={() => setFormat(f.key)}
                  >
                    {f.label}
                  </Button>
                ))}
              </div>
            </div>

            {format !== 'png' && (
              <div className="space-y-1.5">
                <Label htmlFor="crop-quality" className="text-xs">
                  质量（{Math.round(quality * 100)}%）
                </Label>
                <input
                  id="crop-quality"
                  type="range"
                  min={0.6}
                  max={1}
                  step={0.01}
                  value={quality}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) setQuality(clamp(v, 0.6, 1));
                  }}
                  className="h-2 w-full cursor-pointer appearance-none rounded-full bg-muted accent-primary [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary"
                />
              </div>
            )}

            {isCircle && (
              <p className="text-xs text-muted-foreground">
                圆形头像导出 PNG 时保留透明圆角{format === 'jpeg' ? '，JPEG 的外部区域会填白' : ''}
              </p>
            )}

            <Button className="w-full" onClick={exportImage} disabled={busy}>
              <Icon icon="lucide:download" className="mr-1 size-4" />
              {busy ? '导出中…' : `导出 ${FORMAT_OPTIONS.find((f) => f.key === format)?.label}`}
            </Button>
          </CardContent>
        </Card>
      )}
    </main>
  );
}
