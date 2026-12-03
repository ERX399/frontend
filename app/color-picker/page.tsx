'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { track } from '@/lib/track';

const MAX_FILE_SIZE = 50 * 1024 * 1024;
const MAX_SOURCE_PIXELS = 16_000_000;

interface RGB {
  r: number;
  g: number;
  b: number;
}

interface HSL {
  h: number;
  s: number;
  l: number;
}

interface HSV {
  h: number;
  s: number;
  v: number;
}

interface OKLCH {
  l: number;
  c: number;
  h: number;
}

function parseHex(input: string): string | null {
  const raw = input.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{3}$/.test(raw) && !/^[0-9a-fA-F]{6}$/.test(raw)) return null;
  const full =
    raw.length === 3
      ? raw
          .split('')
          .map((char) => char + char)
          .join('')
      : raw;
  return `#${full.toLowerCase()}`;
}

function hexToRgb(hex: string): RGB {
  const raw = hex.replace('#', '');
  return {
    r: Number.parseInt(raw.slice(0, 2), 16),
    g: Number.parseInt(raw.slice(2, 4), 16),
    b: Number.parseInt(raw.slice(4, 6), 16),
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function rgbToHsl({ r, g, b }: RGB): HSL {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (delta !== 0) {
    s = delta / (1 - Math.abs(2 * l - 1));
    if (max === rn) h = ((gn - bn) / delta) % 6;
    else if (max === gn) h = (bn - rn) / delta + 2;
    else h = (rn - gn) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }

  return { h, s: s * 100, l: l * 100 };
}

function rgbToHsv({ r, g, b }: RGB): HSV {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  let h = 0;

  if (delta !== 0) {
    if (max === rn) h = ((gn - bn) / delta) % 6;
    else if (max === gn) h = (bn - rn) / delta + 2;
    else h = (rn - gn) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }

  return { h, s: max === 0 ? 0 : (delta / max) * 100, v: max * 100 };
}

function srgbToLinear(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function rgbToOklch({ r, g, b }: RGB): OKLCH {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  // sRGB → 线性 → XYZ(D65) → LMS → OKLab → OKLCH
  const x = 0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb;
  const y = 0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb;
  const z = 0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb;

  const l_ = Math.cbrt(0.8189330101 * x + 0.3618667424 * y - 0.1288597137 * z);
  const m_ = Math.cbrt(0.0329845436 * x + 0.9293118715 * y + 0.0361456387 * z);
  const s_ = Math.cbrt(0.0482003018 * x + 0.2643662691 * y + 0.633851707 * z);

  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const A = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;

  const c = Math.sqrt(A * A + B * B);
  let h = (Math.atan2(B, A) * 180) / Math.PI;
  if (h < 0) h += 360;
  if (c < 0.0001) h = 0;

  return { l: L, c, h };
}

function hslToRgb(h: number, s: number, l: number): RGB {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;

  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];

  const m = l - c / 2;
  return {
    r: Math.round((r + m) * 255),
    g: Math.round((g + m) * 255),
    b: Math.round((b + m) * 255),
  };
}

function relativeLuminance({ r, g, b }: RGB): number {
  return (
    0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b)
  );
}

function contrastWithBlack(rgb: RGB): number {
  return (relativeLuminance(rgb) + 0.05) / 0.05;
}

function contrastWithWhite(rgb: RGB): number {
  return 1.05 / (relativeLuminance(rgb) + 0.05);
}

function buildSourceCanvas(img: HTMLImageElement): HTMLCanvasElement {
  const naturalW = img.naturalWidth || 1;
  const naturalH = img.naturalHeight || 1;
  const scale = Math.min(1, Math.sqrt(MAX_SOURCE_PIXELS / (naturalW * naturalH)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(naturalW * scale));
  canvas.height = Math.max(1, Math.round(naturalH * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (ctx) ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function extractPalette(source: HTMLCanvasElement): string[] {
  const scale = Math.min(1, 100 / Math.max(source.width, source.height));
  const w = Math.max(1, Math.round(source.width * scale));
  const h = Math.max(1, Math.round(source.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  ctx.drawImage(source, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const buckets = new Map<number, { count: number; r: number; g: number; b: number }>();

  // 每通道取高 4 位分桶，再按桶内均值还原颜色，避免 4096 个桶全量排序
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.count += 1;
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
    } else {
      buckets.set(key, { count: 1, r, g, b });
    }
  }

  const colors = Array.from(buckets.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 8)
    .map((bucket) =>
      rgbToHex(
        bucket.r / bucket.count,
        bucket.g / bucket.count,
        bucket.b / bucket.count,
      ),
    );

  return Array.from(new Set(colors));
}

async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 继续走 execCommand 兜底
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function schemeColor(h: number, s: number, l: number): string {
  const rgb = hslToRgb(h, s / 100, l / 100);
  return rgbToHex(rgb.r, rgb.g, rgb.b);
}

function LevelBadge({ label, pass }: { label: string; pass: boolean }) {
  return (
    <span
      className={`border px-1 text-[10px] leading-4 ${
        pass
          ? 'border-primary text-primary'
          : 'border-border text-muted-foreground'
      }`}
    >
      {label}
      {pass ? ' 通过' : ' 未通过'}
    </span>
  );
}

export default function ColorPickerPage() {
  const [color, setColor] = useState('#3366ff');
  const [hexInput, setHexInput] = useState('#3366ff');
  const [hexInvalid, setHexInvalid] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [copyError, setCopyError] = useState('');
  const copyTimerRef = useRef<number | null>(null);

  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [imageInfo, setImageInfo] = useState<{ w: number; h: number } | null>(null);
  const [imageError, setImageError] = useState('');
  const [palette, setPalette] = useState<string[]>([]);
  const [magnifierOn, setMagnifierOn] = useState(true);
  const [keyCursor, setKeyCursor] = useState<{ x: number; y: number } | null>(null);
  const [canvasFocused, setCanvasFocused] = useState(false);

  const imageElRef = useRef<HTMLImageElement | null>(null);
  const sourceRef = useRef<HTMLCanvasElement | null>(null);
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const magnifierBoxRef = useRef<HTMLDivElement | null>(null);
  const magnifierCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageUrlRef = useRef<string | null>(null);
  const magnifierOnRef = useRef(true);
  const pickingRef = useRef(false);
  const lastPickTrackRef = useRef(0);
  const keyCursorRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current != null) clearTimeout(copyTimerRef.current);
      if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    };
  }, []);

  useEffect(() => {
    magnifierOnRef.current = magnifierOn;
    if (!magnifierOn && magnifierBoxRef.current) {
      magnifierBoxRef.current.style.display = 'none';
    }
  }, [magnifierOn]);

  const derived = useMemo(() => {
    const rgb = hexToRgb(color);
    const hsl = rgbToHsl(rgb);
    const hsv = rgbToHsv(rgb);
    const oklch = rgbToOklch(rgb);
    return {
      rgb,
      hsl,
      hsv,
      oklch,
      hexText: color.toUpperCase(),
      rgbText: `rgb(${rgb.r} ${rgb.g} ${rgb.b})`,
      hslText: `hsl(${Math.round(hsl.h)} ${Math.round(hsl.s)}% ${Math.round(hsl.l)}%)`,
      hsvText: `hsv(${Math.round(hsv.h)}, ${Math.round(hsv.s)}%, ${Math.round(hsv.v)}%)`,
      oklchText: `oklch(${(oklch.l * 100).toFixed(1)}% ${oklch.c.toFixed(3)} ${oklch.h.toFixed(1)})`,
      blackContrast: contrastWithBlack(rgb),
      whiteContrast: contrastWithWhite(rgb),
    };
  }, [color]);

  const schemes = useMemo(() => {
    const { h, s, l } = derived.hsl;
    return [
      { label: '互补色', colors: [schemeColor(h, s, l), schemeColor(h + 180, s, l)] },
      {
        label: '类似色',
        colors: [-60, -30, 0, 30, 60].map((offset) =>
          schemeColor(h + offset, s, l),
        ),
      },
      {
        label: '三角色',
        colors: [0, 120, 240].map((offset) => schemeColor(h + offset, s, l)),
      },
      {
        label: '四角色',
        colors: [0, 90, 180, 270].map((offset) =>
          schemeColor(h + offset, s, l),
        ),
      },
      {
        label: '明度阶梯',
        colors: [15, 32, 50, 68, 85].map((lightness) =>
          schemeColor(h, s, lightness),
        ),
      },
    ];
  }, [derived.hsl]);

  const applyColor = useCallback((value: string) => {
    const parsed = parseHex(value);
    if (!parsed) return;
    setColor(parsed);
    setHexInput(parsed);
    setHexInvalid(false);
  }, []);

  const handleHexChange = (value: string) => {
    setHexInput(value);
    setHexInvalid(false);
    const parsed = parseHex(value);
    if (parsed) setColor(parsed);
  };

  const handleHexBlur = () => {
    if (hexInput.trim() === '') {
      setHexInput(color);
      setHexInvalid(false);
      return;
    }
    const parsed = parseHex(hexInput);
    if (parsed) {
      setColor(parsed);
      setHexInput(parsed);
      setHexInvalid(false);
    } else {
      setHexInvalid(true);
    }
  };

  const copyValue = async (key: string, label: string, value: string) => {
    const ok = await writeClipboard(value);
    if (!ok) {
      setCopyError('复制失败，请手动选中复制');
      return;
    }
    setCopyError('');
    setCopied(key);
    if (copyTimerRef.current != null) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(null);
      copyTimerRef.current = null;
    }, 1500);
    track('使用工具', { 工具: '取色器', 动作: '复制', 格式: label });
  };

  const hideMagnifier = () => {
    if (magnifierBoxRef.current) magnifierBoxRef.current.style.display = 'none';
  };

  const updateMagnifier = (e: React.PointerEvent<HTMLCanvasElement>, px: number, py: number) => {
    const box = magnifierBoxRef.current;
    const mag = magnifierCanvasRef.current;
    const source = sourceRef.current;
    const wrap = canvasWrapRef.current;
    if (!magnifierOnRef.current || !box || !mag || !source || !wrap) {
      hideMagnifier();
      return;
    }
    const size = 96;
    const view = Math.min(14, source.width, source.height);
    const sx = Math.max(0, Math.min(source.width - view, px - view / 2));
    const sy = Math.max(0, Math.min(source.height - view, py - view / 2));
    const ctx = mag.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(source, sx, sy, view, view, 0, 0, size, size);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.strokeRect(size / 2 - 1.5, size / 2 - 1.5, 3, 3);

    const wrapRect = wrap.getBoundingClientRect();
    let left = e.clientX - wrapRect.left + 14;
    let top = e.clientY - wrapRect.top - size - 14;
    if (top < 4) top = e.clientY - wrapRect.top + 14;
    left = Math.max(4, Math.min(wrapRect.width - size - 4, left));
    top = Math.max(4, Math.min(wrapRect.height - size - 4, top));
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
    box.style.display = 'block';
  };

  const sampleSourceAt = (x: number, y: number) => {
    const source = sourceRef.current;
    if (!source) return null;
    const sx = Math.max(0, Math.min(source.width - 1, x));
    const sy = Math.max(0, Math.min(source.height - 1, y));
    const ctx = source.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    const data = ctx.getImageData(sx, sy, 1, 1).data;
    return { rgb: { r: data[0], g: data[1], b: data[2] }, x: sx, y: sy };
  };

  const sampleAt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = displayCanvasRef.current;
    const source = sourceRef.current;
    if (!canvas || !source) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.floor(((e.clientX - rect.left) / rect.width) * source.width);
    const y = Math.floor(((e.clientY - rect.top) / rect.height) * source.height);
    return sampleSourceAt(x, y);
  };

  const applyPicked = (rgb: RGB, withTrack: boolean) => {
    const hex = rgbToHex(rgb.r, rgb.g, rgb.b);
    applyColor(hex);
    if (withTrack) {
      const now = Date.now();
      if (now - lastPickTrackRef.current > 1500) {
        lastPickTrackRef.current = now;
        track('使用工具', { 工具: '取色器', 动作: '取色', 来源: '图片' });
      }
    }
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const sample = sampleAt(e);
    if (!sample) return;
    pickingRef.current = true;
    keyCursorRef.current = { x: sample.x, y: sample.y };
    setKeyCursor({ x: sample.x, y: sample.y });
    if (e.pointerType === 'mouse') {
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    applyPicked(sample.rgb, true);
    updateMagnifier(e, sample.x, sample.y);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const sample = sampleAt(e);
    if (!sample) return;
    updateMagnifier(e, sample.x, sample.y);
    if (pickingRef.current) applyPicked(sample.rgb, false);
  };

  const handleCanvasPointerUp = () => {
    pickingRef.current = false;
  };

  const handleCanvasPointerLeave = () => {
    pickingRef.current = false;
    hideMagnifier();
  };

  const handleCanvasFocus = () => {
    setCanvasFocused(true);
    const source = sourceRef.current;
    if (!source) return;
    if (!keyCursorRef.current) {
      const cursor = {
        x: Math.floor(source.width / 2),
        y: Math.floor(source.height / 2),
      };
      keyCursorRef.current = cursor;
      setKeyCursor(cursor);
    }
  };

  const handleCanvasKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const source = sourceRef.current;
    if (!source) return;
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -1;
    else if (e.key === 'ArrowRight') dx = 1;
    else if (e.key === 'ArrowUp') dy = -1;
    else if (e.key === 'ArrowDown') dy = 1;

    if (dx === 0 && dy === 0) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const cursor = keyCursorRef.current ?? {
          x: Math.floor(source.width / 2),
          y: Math.floor(source.height / 2),
        };
        const sample = sampleSourceAt(cursor.x, cursor.y);
        if (sample) applyPicked(sample.rgb, true);
      }
      return;
    }

    e.preventDefault();
    const step = Math.max(1, Math.round(Math.max(source.width, source.height) * 0.02));
    const base = keyCursorRef.current ?? {
      x: Math.floor(source.width / 2),
      y: Math.floor(source.height / 2),
    };
    const x = Math.max(0, Math.min(source.width - 1, base.x + dx * step));
    const y = Math.max(0, Math.min(source.height - 1, base.y + dy * step));
    keyCursorRef.current = { x, y };
    setKeyCursor({ x, y });
    const sample = sampleSourceAt(x, y);
    if (sample) applyPicked(sample.rgb, true);
  };

  const drawDisplay = useCallback(() => {
    const canvas = displayCanvasRef.current;
    const img = imageElRef.current;
    const source = sourceRef.current;
    if (!canvas || !img || !source) return;
    const parent = canvas.parentElement;
    if (!parent) return;
    const cssW = Math.max(1, Math.floor(parent.clientWidth));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssH = Math.max(1, Math.round(cssW * (source.height / source.width)));
    canvas.width = Math.max(1, Math.round(cssW * dpr));
    canvas.height = Math.max(1, Math.round(cssH * dpr));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  }, []);

  useEffect(() => {
    if (!imageSrc) return;
    drawDisplay();
    const canvas = displayCanvasRef.current;
    const parent = canvas?.parentElement;
    if (!parent) return;
    const observer = new ResizeObserver(() => drawDisplay());
    observer.observe(parent);
    return () => observer.disconnect();
  }, [imageSrc, drawDisplay]);

  const handleImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setImageError('请选择图片文件');
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setImageError('图片超过 50MB，无法处理');
      return;
    }

    setImageError('');
    if (imageUrlRef.current) {
      URL.revokeObjectURL(imageUrlRef.current);
      imageUrlRef.current = null;
    }
    hideMagnifier();
    pickingRef.current = false;
    imageElRef.current = null;
    sourceRef.current = null;
    keyCursorRef.current = null;
    setKeyCursor(null);
    setCanvasFocused(false);
    setImageSrc(null);
    setImageInfo(null);
    setPalette([]);

    const url = URL.createObjectURL(file);
    imageUrlRef.current = url;
    const img = new Image();
    img.onload = () => {
      if (imageUrlRef.current !== url) return;
      imageElRef.current = img;
      const source = buildSourceCanvas(img);
      sourceRef.current = source;
      const colors = extractPalette(source);
      setPalette(colors);
      setImageInfo({ w: img.naturalWidth, h: img.naturalHeight });
      setImageSrc(url);
    };
    img.onerror = () => {
      if (imageUrlRef.current !== url) return;
      URL.revokeObjectURL(url);
      imageUrlRef.current = null;
      setImageError('图片解码失败，请换一张试试');
    };
    img.src = url;
  };

  const removeImage = () => {
    if (imageUrlRef.current) {
      URL.revokeObjectURL(imageUrlRef.current);
      imageUrlRef.current = null;
    }
    imageElRef.current = null;
    sourceRef.current = null;
    setImageSrc(null);
    setImageInfo(null);
    setPalette([]);
    setImageError('');
    hideMagnifier();
    pickingRef.current = false;
    keyCursorRef.current = null;
    setKeyCursor(null);
    setCanvasFocused(false);
  };

  const conversionRows = [
    { key: 'hex', label: 'HEX', value: derived.hexText },
    { key: 'rgb', label: 'RGB', value: derived.rgbText },
    { key: 'hsl', label: 'HSL', value: derived.hslText },
    { key: 'hsv', label: 'HSV', value: derived.hsvText },
    { key: 'oklch', label: 'OKLCH', value: derived.oklchText },
  ];

  const contrastRows = [
    {
      key: 'black',
      label: '黑字',
      textColor: '#000000',
      ratio: derived.blackContrast,
    },
    {
      key: 'white',
      label: '白字',
      textColor: '#ffffff',
      ratio: derived.whiteContrast,
    },
  ];

  return (
    <main className="w-full max-w-lg mx-auto px-4 py-6 space-y-4">
      <div className="flex items-center gap-2">
        <Icon icon="lucide:palette" className="size-6 text-primary" />
        <h1 className="text-xl font-bold">取色器</h1>
      </div>

      <Card>
        <CardContent className="space-y-3 pt-6">
          <div className="flex items-end gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="color-native" className="text-xs">
                选色
              </Label>
              <input
                id="color-native"
                type="color"
                value={color}
                onChange={(e) => applyColor(e.target.value)}
                className="h-9 w-16 cursor-pointer border border-input bg-transparent p-0.5"
              />
            </div>
            <div className="min-w-0 flex-1 space-y-1.5">
              <Label htmlFor="color-hex" className="text-xs">
                HEX
              </Label>
              <Input
                id="color-hex"
                value={hexInput}
                onChange={(e) => handleHexChange(e.target.value)}
                onBlur={handleHexBlur}
                maxLength={7}
                spellCheck={false}
                autoComplete="off"
                placeholder="#3366FF"
                aria-invalid={hexInvalid}
                className="uppercase"
              />
            </div>
          </div>
          {hexInvalid && (
            <p className="text-xs text-destructive">
              请输入 #RGB 或 #RRGGBB 格式，例如 #39f 或 #3399ff
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-1 pt-6">
          <p className="mb-2 text-xs font-medium">颜色值</p>
          {conversionRows.map((row) => (
            <div
              key={row.key}
              className="grid grid-cols-[3.25rem_1fr_auto] items-center gap-2 border-b border-border py-1.5 last:border-b-0"
            >
              <span className="text-[11px] text-muted-foreground">{row.label}</span>
              <span className="min-w-0 break-all font-mono text-xs leading-snug">
                {row.value}
              </span>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`复制 ${row.label}`}
                onClick={() => copyValue(row.key, row.label, row.value)}
              >
                <Icon
                  icon={copied === row.key ? 'lucide:check' : 'lucide:copy'}
                  className="size-3.5"
                />
              </Button>
            </div>
          ))}
          {copyError && <p className="pt-1 text-xs text-destructive">{copyError}</p>}

          <div className="space-y-2 border-t border-border pt-3">
            <p className="text-xs font-medium">文字对比度</p>
            {contrastRows.map((row) => (
              <div key={row.key} className="flex flex-wrap items-center gap-2">
                <span
                  className="flex size-7 shrink-0 items-center justify-center border border-border text-sm font-bold"
                  style={{ backgroundColor: color, color: row.textColor }}
                  aria-hidden="true"
                >
                  Aa
                </span>
                <span className="text-xs text-muted-foreground">{row.label}</span>
                <span className="font-mono text-xs">{row.ratio.toFixed(2)}:1</span>
                <LevelBadge label="AA" pass={row.ratio >= 4.5} />
                <LevelBadge label="AAA" pass={row.ratio >= 7} />
              </div>
            ))}
            <p className="text-[11px] text-muted-foreground">
              按 WCAG 相对亮度计算，正文 AA ≥ 4.5:1，AAA ≥ 7:1
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 pt-6">
          <p className="text-xs font-medium">配色方案</p>
          {schemes.map((scheme) => (
            <div key={scheme.label} className="space-y-1.5">
              <p className="text-[11px] text-muted-foreground">{scheme.label}</p>
              <div className="flex gap-1.5">
                {scheme.colors.map((swatch) => (
                  <button
                    key={`${scheme.label}-${swatch}`}
                    type="button"
                    onClick={() => applyColor(swatch)}
                    aria-label={`设为主色 ${swatch.toUpperCase()}`}
                    className="group min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span
                      className="block h-10 w-full border border-border"
                      style={{ backgroundColor: swatch }}
                    />
                    <span className="mt-0.5 block truncate font-mono text-[10px] text-muted-foreground group-hover:text-foreground">
                      {swatch.toUpperCase()}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 pt-6">
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1 space-y-1.5">
              <Label htmlFor="color-image" className="text-xs">
                从图片取色
              </Label>
              <input
                id="color-image"
                type="file"
                accept="image/*"
                onChange={handleImageFile}
                className="flex h-9 w-full items-center border border-input bg-background px-1.5 text-sm file:mr-3 file:px-3 file:py-1 file:border-0 file:bg-primary file:text-primary-foreground file:text-sm file:cursor-pointer"
              />
            </div>
            {imageSrc && (
              <Button
                variant="outline"
                size="icon-lg"
                aria-label="移除图片"
                onClick={removeImage}
              >
                <Icon icon="lucide:trash-2" className="size-4" />
              </Button>
            )}
          </div>
          {imageError && <p className="text-xs text-destructive">{imageError}</p>}

          {imageSrc && (
            <>
              <div ref={canvasWrapRef} className="relative">
                <canvas
                  ref={displayCanvasRef}
                  tabIndex={0}
                  onPointerDown={handleCanvasPointerDown}
                  onPointerMove={handleCanvasPointerMove}
                  onPointerUp={handleCanvasPointerUp}
                  onPointerCancel={handleCanvasPointerUp}
                  onPointerLeave={handleCanvasPointerLeave}
                  onFocus={handleCanvasFocus}
                  onBlur={() => setCanvasFocused(false)}
                  onKeyDown={handleCanvasKeyDown}
                  aria-label="图片取色区域，点击或拖动取像素颜色，方向键移动取样点，回车确认"
                  className="block h-auto w-full cursor-crosshair touch-manipulation outline outline-1 outline-border focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
                />
                {canvasFocused && keyCursor && sourceRef.current && (
                  <div
                    className="pointer-events-none absolute z-10 size-3 -translate-x-1/2 -translate-y-1/2 border-2 border-primary"
                    style={{
                      left: `${(keyCursor.x / sourceRef.current.width) * 100}%`,
                      top: `${(keyCursor.y / sourceRef.current.height) * 100}%`,
                    }}
                  />
                )}
                <div
                  ref={magnifierBoxRef}
                  style={{ display: 'none' }}
                  className="pointer-events-none absolute left-0 top-0 z-10 size-24 overflow-hidden border border-primary bg-background"
                >
                  <canvas
                    ref={magnifierCanvasRef}
                    width={96}
                    height={96}
                    className="size-full"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-muted-foreground">
                  点击或拖动图片取色
                  {imageInfo ? ` · 原图 ${imageInfo.w}×${imageInfo.h}` : ''}
                </p>
                <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
                  放大镜
                  <Switch
                    checked={magnifierOn}
                    onCheckedChange={setMagnifierOn}
                    aria-label="显示放大镜"
                  />
                </label>
              </div>

              {palette.length > 0 && (
                <div className="space-y-2 border-t border-border pt-3">
                  <p className="text-xs font-medium">图片主色</p>
                  <p className="text-[11px] text-muted-foreground">
                    缩小到 100px 内按每通道 4 位分桶，取出现最多的颜色，点击设为主色
                  </p>
                  <div className="grid grid-cols-4 gap-1.5">
                    {palette.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        onClick={() => applyColor(swatch)}
                        aria-label={`设为主色 ${swatch.toUpperCase()}`}
                        className="group min-w-0 text-left focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <span
                          className="block h-9 w-full border border-border"
                          style={{ backgroundColor: swatch }}
                        />
                        <span className="mt-0.5 block truncate font-mono text-[10px] text-muted-foreground group-hover:text-foreground">
                          {swatch.toUpperCase()}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
