'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import { Icon } from '@/components/ui/icon';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { track } from '@/lib/track';

const MAX_FILE = 50 * 1024 * 1024;
const LARGE_EDGE = 6000;

type Fill = 'transparent' | 'white';

interface Slot {
  row: number;
  col: number;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  outW: number;
  outH: number;
}

interface Slice {
  url: string;
  name: string;
  row: number;
  col: number;
  blob: Blob;
}

const PRESETS: { label: string; rows: number; cols: number }[] = [
  { label: '2×2', rows: 2, cols: 2 },
  { label: '3×3', rows: 3, cols: 3 },
  { label: '2×3', rows: 2, cols: 3 },
  { label: '3×2', rows: 3, cols: 2 },
  { label: '1×2', rows: 1, cols: 2 },
  { label: '1×3', rows: 1, cols: 3 },
  { label: '4×4', rows: 4, cols: 4 },
];

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

const parseNumber = (raw: string, min: number, max: number, fallback: number) => {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return clamp(Math.round(n), min, max);
};

const buildSlots = (
  imgW: number,
  imgH: number,
  rows: number,
  cols: number,
  margin: number,
  gap: number,
): Slot[] | null => {
  if (imgW < cols || imgH < rows) return null;

  // 边界按累计比例四舍五入，最后一块正好贴到右/下边缘，不会少 1px
  const xb = Array.from({ length: cols + 1 }, (_, i) => Math.round((i * imgW) / cols));
  const yb = Array.from({ length: rows + 1 }, (_, i) => Math.round((i * imgH) / rows));
  // 相邻两块各分一半间距，拼起来正好是一个完整间距
  const gapStart = Math.ceil(gap / 2);
  const gapEnd = Math.floor(gap / 2);

  const slots: Slot[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const sw = xb[c + 1] - xb[c];
      const sh = yb[r + 1] - yb[r];
      const padLeft = c === 0 ? margin : gapStart;
      const padRight = c === cols - 1 ? margin : gapEnd;
      const padTop = r === 0 ? margin : gapStart;
      const padBottom = r === rows - 1 ? margin : gapEnd;
      slots.push({
        row: r,
        col: c,
        sx: xb[c],
        sy: yb[r],
        sw,
        sh,
        padLeft,
        padRight,
        padTop,
        padBottom,
        outW: sw + padLeft + padRight,
        outH: sh + padTop + padBottom,
      });
    }
  }
  return slots;
};

export default function ImageGridSplitPage() {
  const [src, setSrc] = useState<string | null>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [natural, setNatural] = useState({ w: 0, h: 0 });
  const [rows, setRows] = useState(3);
  const [cols, setCols] = useState(3);
  const [margin, setMargin] = useState(0);
  const [gap, setGap] = useState(0);
  const [fill, setFill] = useState<Fill>('transparent');
  const [baseName, setBaseName] = useState('图片');
  const [slices, setSlices] = useState<Slice[]>([]);
  const [busy, setBusy] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [error, setError] = useState('');

  const imgUrlRef = useRef<string | null>(null);
  const slicesRef = useRef<Slice[]>([]);
  const aliveRef = useRef(true);
  const generatingRef = useRef(false);
  const loadIdRef = useRef(0);

  const slots = image ? buildSlots(natural.w, natural.h, rows, cols, margin, gap) : null;
  const layoutError = image && !slots ? '图片像素太少，放不下这么多行/列，请减少行列数' : '';
  const tooLarge = Math.max(natural.w, natural.h) > LARGE_EDGE;
  const sizeSummary = slots
    ? (() => {
        const widths = slots.map((s) => s.outW);
        const heights = slots.map((s) => s.outH);
        const wMin = Math.min(...widths);
        const wMax = Math.max(...widths);
        const hMin = Math.min(...heights);
        const hMax = Math.max(...heights);
        return {
          w: wMin === wMax ? `${wMin}` : `${wMin}–${wMax}`,
          h: hMin === hMax ? `${hMin}` : `${hMin}–${hMax}`,
        };
      })()
    : null;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (imgUrlRef.current) URL.revokeObjectURL(imgUrlRef.current);
      slicesRef.current.forEach((s) => URL.revokeObjectURL(s.url));
    };
  }, []);

  const clearSlices = useCallback(() => {
    slicesRef.current.forEach((s) => URL.revokeObjectURL(s.url));
    slicesRef.current = [];
    setSlices([]);
  }, []);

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
      const loadId = ++loadIdRef.current;
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        if (!aliveRef.current || loadId !== loadIdRef.current) {
          URL.revokeObjectURL(url);
          return;
        }
        if (imgUrlRef.current) URL.revokeObjectURL(imgUrlRef.current);
        imgUrlRef.current = url;
        clearSlices();
        setImage(img);
        setNatural({ w: img.naturalWidth, h: img.naturalHeight });
        setSrc(url);
        setBaseName(file.name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '-') || '图片');
        setError('');
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        if (loadId === loadIdRef.current) setError('图片解码失败，请换一张试试');
      };
      img.src = url;
    },
    [clearSlices],
  );

  const resetAll = useCallback(() => {
    loadIdRef.current += 1;
    if (imgUrlRef.current) URL.revokeObjectURL(imgUrlRef.current);
    imgUrlRef.current = null;
    clearSlices();
    setSrc(null);
    setImage(null);
    setNatural({ w: 0, h: 0 });
    setError('');
  }, [clearSlices]);

  const generate = async () => {
    if (!image || !slots || generatingRef.current) return;
    generatingRef.current = true;
    const srcAtStart = src;
    setBusy(true);
    setError('');
    const next: Slice[] = [];
    try {
      for (const s of slots) {
        const canvas = document.createElement('canvas');
        canvas.width = s.outW;
        canvas.height = s.outH;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('canvas');
        if (fill === 'white') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, s.outW, s.outH);
        }
        ctx.drawImage(image, s.sx, s.sy, s.sw, s.sh, s.padLeft, s.padTop, s.sw, s.sh);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('blob');
        next.push({
          url: URL.createObjectURL(blob),
          name: `${baseName}-第${s.row + 1}行第${s.col + 1}列.png`,
          row: s.row,
          col: s.col,
          blob,
        });
      }
      if (!aliveRef.current || imgUrlRef.current !== srcAtStart) {
        next.forEach((s) => URL.revokeObjectURL(s.url));
        return;
      }
      slicesRef.current.forEach((s) => URL.revokeObjectURL(s.url));
      slicesRef.current = next;
      setSlices(next);
      track('使用工具', { 工具: '九宫格切图', 动作: '生成', 行: rows, 列: cols, 张数: next.length });
    } catch {
      next.forEach((s) => URL.revokeObjectURL(s.url));
      setError('切片生成失败，请重试或换一张图片');
    } finally {
      generatingRef.current = false;
      setBusy(false);
    }
  };

  const downloadZip = async () => {
    if (!slices.length) return;
    setZipping(true);
    try {
      const zip = new JSZip();
      slices.forEach((s) => zip.file(s.name, s.blob));
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${baseName}-九宫格.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 3000);
      track('使用工具', { 工具: '九宫格切图', 动作: '打包', 张数: slices.length });
    } catch {
      setError('打包失败，请重试');
    } finally {
      setZipping(false);
    }
  };

  return (
    <main className="w-full max-w-lg mx-auto px-4 py-6 space-y-4">
      <div className="flex items-center gap-2">
        <Icon icon="lucide:grid-3x3" className="size-6 text-primary" />
        <h1 className="text-xl font-bold">九宫格切图</h1>
      </div>

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1 space-y-1.5">
              <Label htmlFor="split-file" className="text-xs">
                选择图片
              </Label>
              <input
                id="split-file"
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

          <div className="space-y-1.5">
            <Label className="text-xs">网格预设</Label>
            <div role="group" aria-label="网格预设" className="grid grid-cols-4 gap-1.5">
              {PRESETS.map((p) => {
                const active = rows === p.rows && cols === p.cols;
                return (
                  <Button
                    key={p.label}
                    type="button"
                    variant={active ? 'default' : 'outline'}
                    aria-pressed={active}
                    onClick={() => {
                      setRows(p.rows);
                      setCols(p.cols);
                    }}
                    className="px-1 text-xs"
                  >
                    {p.label}
                  </Button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="split-rows" className="text-xs">
                行数（1-8）
              </Label>
              <Input
                id="split-rows"
                type="number"
                min={1}
                max={8}
                value={rows}
                onChange={(e) => setRows(parseNumber(e.target.value, 1, 8, rows))}
                className="h-8"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="split-cols" className="text-xs">
                列数（1-8）
              </Label>
              <Input
                id="split-cols"
                type="number"
                min={1}
                max={8}
                value={cols}
                onChange={(e) => setCols(parseNumber(e.target.value, 1, 8, cols))}
                className="h-8"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="split-margin" className="text-xs">
                外边距（0-50px）
              </Label>
              <Input
                id="split-margin"
                type="number"
                min={0}
                max={50}
                value={margin}
                onChange={(e) => setMargin(parseNumber(e.target.value, 0, 50, margin))}
                className="h-8"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="split-gap" className="text-xs">
                格子间距（0-50px）
              </Label>
              <Input
                id="split-gap"
                type="number"
                min={0}
                max={50}
                value={gap}
                onChange={(e) => setGap(parseNumber(e.target.value, 0, 50, gap))}
                className="h-8"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">间距填充色</Label>
            <div role="group" aria-label="间距填充色" className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { key: 'transparent', label: '透明' },
                  { key: 'white', label: '白色' },
                ] as { key: Fill; label: string }[]
              ).map((f) => (
                <Button
                  key={f.key}
                  type="button"
                  variant={fill === f.key ? 'default' : 'outline'}
                  aria-pressed={fill === f.key}
                  onClick={() => setFill(f.key)}
                >
                  {f.label}
                </Button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              外边距与格子间距会填充到切片边缘，拼接后得到四周和格子间留白的完整图
            </p>
          </div>

          {(error || layoutError) && <p className="text-xs text-destructive">{error || layoutError}</p>}

          {tooLarge && (
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <Icon icon="lucide:triangle-alert" className="mt-0.5 size-3.5 shrink-0" />
              图片最长边超过 6000px，仍可处理，但请注意浏览器内存占用
            </p>
          )}

          <Button className="w-full" onClick={generate} disabled={!image || !slots || busy}>
            {busy ? <Spinner className="size-4 mr-1" /> : <Icon icon="lucide:scissors" className="size-4 mr-1" />}
            {busy ? '生成中…' : `生成 ${rows * cols} 张切片`}
          </Button>
        </CardContent>
      </Card>

      {!src ? (
        <Card>
          <CardContent className="pt-6">
            <label
              htmlFor="split-file"
              className="flex cursor-pointer flex-col items-center justify-center gap-2 border border-dashed border-border py-14 text-muted-foreground transition-colors duration-75 hover:border-foreground"
            >
              <Icon icon="lucide:layout-grid" className="size-8" />
              <span className="text-sm">上传一张图片开始切分</span>
              <span className="text-xs">所有处理都在本地浏览器完成</span>
            </label>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="space-y-3 pt-6">
            <div className="relative overflow-hidden border border-border bg-muted/30">
              <img src={src} alt="九宫格预览" draggable={false} className="block h-auto w-full select-none" />
              {slots && (
                <div className="pointer-events-none absolute inset-0">
                  {slots.map((s) => (
                    <div
                      key={`${s.row}-${s.col}`}
                      className="absolute border border-white/90"
                      style={{
                        left: `${(s.sx / natural.w) * 100}%`,
                        top: `${(s.sy / natural.h) * 100}%`,
                        width: `${(s.sw / natural.w) * 100}%`,
                        height: `${(s.sh / natural.h) * 100}%`,
                        boxShadow: '0 0 0 1px rgba(0, 0, 0, 0.35)',
                      }}
                    />
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>
                共 {rows * cols} 块 · {rows} 行 × {cols} 列
              </span>
              {sizeSummary && (
                <span>
                  每块 {sizeSummary.w} × {sizeSummary.h} px（含边距）
                </span>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {slices.length > 0 && (
        <Card>
          <CardContent className="space-y-3 pt-6">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">已生成 {slices.length} 张切片</p>
              <Button variant="outline" onClick={downloadZip} disabled={zipping} className="gap-1.5">
                {zipping ? <Spinner className="size-4" /> : <Icon icon="lucide:package" className="size-4" />}
                {zipping ? '打包中…' : '打包下载 ZIP'}
              </Button>
            </div>

            <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
              {slices.map((s) => (
                <div
                  key={`${s.row}-${s.col}`}
                  className="relative overflow-hidden border border-border"
                  style={{
                    backgroundImage:
                      'linear-gradient(45deg, rgba(128,128,128,0.2) 25%, transparent 25%, transparent 75%, rgba(128,128,128,0.2) 75%), linear-gradient(45deg, rgba(128,128,128,0.2) 25%, transparent 25%, transparent 75%, rgba(128,128,128,0.2) 75%)',
                    backgroundPosition: '0 0, 6px 6px',
                    backgroundSize: '12px 12px',
                  }}
                >
                  <img src={s.url} alt={`第${s.row + 1}行第${s.col + 1}列`} className="block h-auto w-full" />
                  <span className="absolute bottom-0 left-0 bg-background/85 px-1 text-[10px] leading-4 text-muted-foreground">
                    {s.row + 1}-{s.col + 1}
                  </span>
                  <a
                    href={s.url}
                    download={s.name}
                    aria-label={`下载第${s.row + 1}行第${s.col + 1}列`}
                    className="absolute bottom-1 right-1 flex size-8 items-center justify-center border border-border bg-background/90 text-foreground transition-colors duration-75 hover:bg-foreground hover:text-background focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <Icon icon="lucide:download" className="size-3.5" />
                  </a>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </main>
  );
}
