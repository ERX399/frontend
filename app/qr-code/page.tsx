'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { Icon } from '@/components/ui/icon';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Spinner } from '@/components/ui/spinner';
import { track } from '@/lib/track';

type QrKind = 'text' | 'url' | 'wifi' | 'email' | 'phone' | 'sms';
type WifiEnc = 'WPA' | 'WEP' | 'nopass';
type ErrorLevel = 'L' | 'M' | 'Q' | 'H';

const KINDS: { id: QrKind; label: string }[] = [
  { id: 'text', label: '文本' },
  { id: 'url', label: '网址' },
  { id: 'wifi', label: 'Wi-Fi' },
  { id: 'email', label: '邮件' },
  { id: 'phone', label: '电话' },
  { id: 'sms', label: '短信' },
];

const KIND_LABELS: Record<QrKind, string> = {
  text: '文本',
  url: '网址',
  wifi: 'Wi-Fi',
  email: '邮件',
  phone: '电话',
  sms: '短信',
};

const WIFI_ENCRYPTIONS: { id: WifiEnc; label: string }[] = [
  { id: 'WPA', label: 'WPA' },
  { id: 'WEP', label: 'WEP' },
  { id: 'nopass', label: '无' },
];

const ERROR_LEVELS: ErrorLevel[] = ['L', 'M', 'Q', 'H'];

const RANGE_CLASS =
  'flex-1 h-2 appearance-none rounded-full bg-muted accent-primary cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary';

const SMALL_BUTTON_CLASS = 'h-8 border text-xs transition-colors duration-75 focus-visible:outline-2 focus-visible:outline-ring';

function clampInt(value: string, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function normalizeUrl(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function escapeWifi(value: string): string {
  return value.replace(/([\\;,:"])/g, '\\$1');
}

function triggerDownload(href: string, filename: string) {
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed'));
    img.src = src;
  });
}

// jsQR 一次只解一个码，多码图片只取它定位到的第一个。
function scanCodes(frame: ImageData): string[] {
  const code = jsQR(frame.data, frame.width, frame.height, { inversionAttempts: 'attemptBoth' });
  return code ? [code.data] : [];
}

async function scanImage(img: HTMLImageElement): Promise<string[]> {
  const longest = Math.max(img.naturalWidth, img.naturalHeight);
  const scale = longest > 1600 ? 1600 / longest : 1;

  const run = (factor: number) => {
    const width = Math.max(1, Math.round(img.naturalWidth * factor));
    const height = Math.max(1, Math.round(img.naturalHeight * factor));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('canvas unavailable');
    ctx.drawImage(img, 0, 0, width, height);
    return scanCodes(ctx.getImageData(0, 0, width, height));
  };

  const found = run(scale);
  if (!found.length && scale < 1) return run(1);
  return found;
}

function toWebUrl(text: string): string | null {
  const trimmed = text.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^www\./i.test(trimmed)) return `https://${trimmed}`;
  return null;
}

export default function QrCodePage() {
  const [tab, setTab] = useState<'generate' | 'recognize'>('generate');

  const [kind, setKind] = useState<QrKind>('text');
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [ssid, setSsid] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const [wifiEnc, setWifiEnc] = useState<WifiEnc>('WPA');
  const [wifiHidden, setWifiHidden] = useState(false);
  const [emailTo, setEmailTo] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');
  const [phone, setPhone] = useState('');
  const [smsNumber, setSmsNumber] = useState('');
  const [smsBody, setSmsBody] = useState('');

  const [sizeInput, setSizeInput] = useState('256');
  const [marginInput, setMarginInput] = useState('2');
  const [errorLevel, setErrorLevel] = useState<ErrorLevel>('M');
  const [darkColor, setDarkColor] = useState('#000000');
  const [lightColor, setLightColor] = useState('#ffffff');

  const size = clampInt(sizeInput, 128, 1024, 256);
  const margin = clampInt(marginInput, 0, 8, 2);

  const [previewReady, setPreviewReady] = useState(false);
  const [genError, setGenError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [recognizing, setRecognizing] = useState(false);
  const recognizingRef = useRef(false);
  const [dragOver, setDragOver] = useState(false);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<string | null>(null);
  const [scanError, setScanError] = useState('');
  const [resultCopied, setResultCopied] = useState<'idle' | 'copied' | 'error'>('idle');
  const imageUrlRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const trimmedUrl = url.trim();
  const normalizedUrl = normalizeUrl(url);

  let content = '';
  let empty = false;
  switch (kind) {
    case 'text':
      empty = !text.trim();
      content = text;
      break;
    case 'url':
      empty = !trimmedUrl;
      content = normalizedUrl;
      break;
    case 'wifi': {
      empty = !ssid.trim();
      const type = wifiEnc === 'nopass' ? 'nopass' : wifiEnc;
      let payload = `WIFI:T:${type};S:${escapeWifi(ssid)};`;
      if (type !== 'nopass') payload += `P:${escapeWifi(wifiPassword)};`;
      if (wifiHidden) payload += 'H:true;';
      content = `${payload};`;
      break;
    }
    case 'email': {
      empty = !emailTo.trim();
      const params: string[] = [];
      if (emailSubject.trim()) params.push(`subject=${encodeURIComponent(emailSubject)}`);
      if (emailBody.trim()) params.push(`body=${encodeURIComponent(emailBody)}`);
      content = `mailto:${emailTo.trim()}${params.length ? `?${params.join('&')}` : ''}`;
      break;
    }
    case 'phone': {
      empty = !phone.trim();
      content = `tel:${phone.trim().replace(/\s+/g, '')}`;
      break;
    }
    case 'sms': {
      empty = !smsNumber.trim();
      content = `SMSTO:${smsNumber.trim().replace(/\s+/g, '')}:${smsBody}`;
      break;
    }
  }

  const emptyHint = empty
    ? kind === 'wifi' && !ssid.trim()
      ? '请填写 Wi-Fi 名称（SSID）'
      : '请先填写要生成的内容'
    : '';

  useEffect(() => {
    if (tab !== 'generate') return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (empty || !content) {
      setPreviewReady(false);
      setGenError('');
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      QRCode.toCanvas(canvas, content, {
        width: 256,
        margin,
        errorCorrectionLevel: errorLevel,
        color: { dark: darkColor, light: lightColor },
      })
        .then(() => {
          if (cancelled) return;
          canvas.style.width = '';
          canvas.style.height = '';
          setPreviewReady(true);
          setGenError('');
        })
        .catch(() => {
          if (cancelled) return;
          setPreviewReady(false);
          setGenError('内容超出二维码容量，请缩短内容或降低纠错级别');
        });
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [tab, content, empty, margin, errorLevel, darkColor, lightColor]);

  const copyContent = useCallback(async () => {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopyState('copied');
    } catch {
      setCopyState('error');
    }
    window.setTimeout(() => setCopyState('idle'), 2000);
  }, [content]);

  const downloadPng = useCallback(async () => {
    if (!content || exporting) return;
    setExporting(true);
    try {
      const dataUrl = await QRCode.toDataURL(content, {
        width: size,
        margin,
        errorCorrectionLevel: errorLevel,
        color: { dark: darkColor, light: lightColor },
      });
      triggerDownload(dataUrl, `二维码-${KIND_LABELS[kind]}.png`);
      track('使用工具', { 工具: '二维码工具', 动作: '下载', 格式: 'PNG' });
      setGenError('');
    } catch {
      setGenError('内容超出二维码容量，请缩短内容或降低纠错级别');
    } finally {
      setExporting(false);
    }
  }, [content, exporting, size, margin, errorLevel, darkColor, lightColor, kind]);

  const downloadSvg = useCallback(async () => {
    if (!content || exporting) return;
    setExporting(true);
    try {
      const svg = await QRCode.toString(content, {
        type: 'svg',
        width: size,
        margin,
        errorCorrectionLevel: errorLevel,
        color: { dark: darkColor, light: lightColor },
      });
      const objectUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
      triggerDownload(objectUrl, `二维码-${KIND_LABELS[kind]}.svg`);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      track('使用工具', { 工具: '二维码工具', 动作: '下载', 格式: 'SVG' });
      setGenError('');
    } catch {
      setGenError('内容超出二维码容量，请缩短内容或降低纠错级别');
    } finally {
      setExporting(false);
    }
  }, [content, exporting, size, margin, errorLevel, darkColor, lightColor, kind]);

  const replaceImageUrl = useCallback((next: string | null) => {
    if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    imageUrlRef.current = next;
    setImageUrl(next);
  }, []);

  useEffect(() => {
    return () => {
      if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    };
  }, []);

  const recognize = useCallback(
    async (file: File) => {
      if (recognizingRef.current) return;
      if (!file.type.startsWith('image/')) {
        setScanResult(null);
        replaceImageUrl(null);
        setScanError('请选择图片文件');
        return;
      }
      if (file.size > 50 * 1024 * 1024) {
        setScanResult(null);
        replaceImageUrl(null);
        setScanError('图片超过 50MB，请先压缩后再试');
        return;
      }

      recognizingRef.current = true;
      setRecognizing(true);
      setScanResult(null);
      setScanError('');
      setResultCopied('idle');

      const objectUrl = URL.createObjectURL(file);
      replaceImageUrl(objectUrl);

      try {
        const img = await loadImage(objectUrl);
        const codes = await scanImage(img);
        if (!codes.length) {
          setScanError('没有在图片里找到二维码，换一张更清晰、更完整的图片试试');
        } else if (!codes[0]) {
          setScanError('识别到二维码，但里面没有可读内容');
        } else {
          setScanResult(codes[0]);
          track('使用工具', { 工具: '二维码工具', 动作: '识别' });
        }
      } catch {
        setScanError('图片读取失败，请换一张图片');
      } finally {
        recognizingRef.current = false;
        setRecognizing(false);
      }
    },
    [replaceImageUrl],
  );

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (!item.type.startsWith('image/')) continue;
        const file = item.getAsFile();
        if (!file) break;
        event.preventDefault();
        setTab('recognize');
        void recognize(file);
        break;
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [recognize]);

  const handleFile = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (file) {
        setTab('recognize');
        void recognize(file);
      }
    },
    [recognize],
  );

  const handleDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      setDragOver(false);
      const file = event.dataTransfer.files?.[0];
      if (file) void recognize(file);
    },
    [recognize],
  );

  const copyResult = useCallback(async () => {
    if (!scanResult) return;
    try {
      await navigator.clipboard.writeText(scanResult);
      setResultCopied('copied');
    } catch {
      setResultCopied('error');
    }
    window.setTimeout(() => setResultCopied('idle'), 2000);
  }, [scanResult]);

  const openInGenerate = useCallback(() => {
    if (!scanResult) return;
    const value = scanResult;
    if (toWebUrl(value)) {
      setKind('url');
      setUrl(value);
    } else {
      setKind('text');
      setText(value);
    }
    setTab('generate');
  }, [scanResult]);

  const resultUrl = scanResult ? toWebUrl(scanResult) : null;

  return (
    <main className="w-full max-w-lg mx-auto px-4 py-6 space-y-4">
      <div className="flex items-center gap-2">
        <Icon icon="lucide:qr-code" className="size-6 text-primary" />
        <h1 className="text-xl font-bold">二维码工具</h1>
      </div>

      <div role="tablist" aria-label="二维码工具" className="grid grid-cols-2 border border-border">
        <button
          type="button"
          role="tab"
          id="qr-tab-generate"
          aria-selected={tab === 'generate'}
          aria-controls="qr-panel-generate"
          onClick={() => setTab('generate')}
          className={`flex h-9 items-center justify-center gap-1.5 border-r border-border text-sm font-medium transition-colors duration-75 focus-visible:outline-2 focus-visible:outline-ring ${
            tab === 'generate' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <Icon icon="lucide:qr-code" className="size-4" />
          生成
        </button>
        <button
          type="button"
          role="tab"
          id="qr-tab-recognize"
          aria-selected={tab === 'recognize'}
          aria-controls="qr-panel-recognize"
          onClick={() => setTab('recognize')}
          className={`flex h-9 items-center justify-center gap-1.5 text-sm font-medium transition-colors duration-75 focus-visible:outline-2 focus-visible:outline-ring ${
            tab === 'recognize' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <Icon icon="lucide:scan-line" className="size-4" />
          识别
        </button>
      </div>

      {tab === 'generate' && (
        <div role="tabpanel" id="qr-panel-generate" aria-labelledby="qr-tab-generate" className="space-y-4">
          <Card>
            <CardContent className="space-y-4 pt-6">
              <div className="space-y-1.5">
                <Label className="text-xs">内容类型</Label>
                <div className="grid grid-cols-3 gap-2">
                  {KINDS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={kind === item.id}
                      onClick={() => setKind(item.id)}
                      className={`${SMALL_BUTTON_CLASS} ${
                        kind === item.id
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border text-muted-foreground hover:border-foreground hover:text-foreground'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {kind === 'text' && (
                <div className="space-y-1.5">
                  <Label htmlFor="qr-text" className="text-xs">文本内容</Label>
                  <Textarea
                    id="qr-text"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="输入任意文本"
                    rows={4}
                  />
                </div>
              )}

              {kind === 'url' && (
                <div className="space-y-1.5">
                  <Label htmlFor="qr-url" className="text-xs">网址</Label>
                  <Input
                    id="qr-url"
                    type="text"
                    inputMode="url"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="example.com"
                  />
                  {trimmedUrl && normalizedUrl !== trimmedUrl && (
                    <p className="break-all text-xs text-muted-foreground">将按 {normalizedUrl} 生成</p>
                  )}
                </div>
              )}

              {kind === 'wifi' && (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="qr-ssid" className="text-xs">网络名称（SSID）</Label>
                    <Input
                      id="qr-ssid"
                      type="text"
                      value={ssid}
                      onChange={(e) => setSsid(e.target.value)}
                      placeholder="MyWiFi"
                      autoComplete="off"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="qr-wifi-password" className="text-xs">密码</Label>
                    <Input
                      id="qr-wifi-password"
                      type="text"
                      value={wifiPassword}
                      onChange={(e) => setWifiPassword(e.target.value)}
                      placeholder="留空表示无密码"
                      autoComplete="off"
                      disabled={wifiEnc === 'nopass'}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">加密方式</Label>
                    <div className="grid grid-cols-3 gap-2">
                      {WIFI_ENCRYPTIONS.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={wifiEnc === item.id}
                          onClick={() => setWifiEnc(item.id)}
                          className={`${SMALL_BUTTON_CLASS} ${
                            wifiEnc === item.id
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-border text-muted-foreground hover:border-foreground hover:text-foreground'
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <Label htmlFor="qr-wifi-hidden" className="text-xs">隐藏网络</Label>
                    <Switch
                      id="qr-wifi-hidden"
                      checked={wifiHidden}
                      onCheckedChange={setWifiHidden}
                      aria-label="隐藏网络"
                    />
                  </div>
                </div>
              )}

              {kind === 'email' && (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="qr-email-to" className="text-xs">收件人</Label>
                    <Input
                      id="qr-email-to"
                      type="email"
                      value={emailTo}
                      onChange={(e) => setEmailTo(e.target.value)}
                      placeholder="name@example.com"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="qr-email-subject" className="text-xs">主题</Label>
                    <Input
                      id="qr-email-subject"
                      type="text"
                      value={emailSubject}
                      onChange={(e) => setEmailSubject(e.target.value)}
                      placeholder="可选"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="qr-email-body" className="text-xs">正文</Label>
                    <Textarea
                      id="qr-email-body"
                      value={emailBody}
                      onChange={(e) => setEmailBody(e.target.value)}
                      placeholder="可选"
                      rows={3}
                    />
                  </div>
                </div>
              )}

              {kind === 'phone' && (
                <div className="space-y-1.5">
                  <Label htmlFor="qr-phone" className="text-xs">电话号码</Label>
                  <Input
                    id="qr-phone"
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+86 138 0000 0000"
                  />
                </div>
              )}

              {kind === 'sms' && (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="qr-sms-number" className="text-xs">电话号码</Label>
                    <Input
                      id="qr-sms-number"
                      type="tel"
                      value={smsNumber}
                      onChange={(e) => setSmsNumber(e.target.value)}
                      placeholder="+86 138 0000 0000"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="qr-sms-body" className="text-xs">短信内容</Label>
                    <Textarea
                      id="qr-sms-body"
                      value={smsBody}
                      onChange={(e) => setSmsBody(e.target.value)}
                      placeholder="可选"
                      rows={3}
                    />
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-4 pt-6">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="qr-size-range" className="text-xs">尺寸（像素）</Label>
                  <Input
                    type="number"
                    aria-label="尺寸（像素）"
                    min={128}
                    max={1024}
                    step={1}
                    value={sizeInput}
                    onChange={(e) => setSizeInput(e.target.value)}
                    onBlur={() => setSizeInput(String(size))}
                    className="h-8 w-20 px-2 text-right text-xs"
                  />
                </div>
                <input
                  id="qr-size-range"
                  type="range"
                  min={128}
                  max={1024}
                  step={8}
                  value={size}
                  onChange={(e) => setSizeInput(e.target.value)}
                  className={RANGE_CLASS}
                />
                <p className="text-right text-xs text-muted-foreground">128 – 1024</p>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="qr-margin-range" className="text-xs">边距</Label>
                  <Input
                    type="number"
                    aria-label="边距"
                    min={0}
                    max={8}
                    step={1}
                    value={marginInput}
                    onChange={(e) => setMarginInput(e.target.value)}
                    onBlur={() => setMarginInput(String(margin))}
                    className="h-8 w-16 px-2 text-right text-xs"
                  />
                </div>
                <input
                  id="qr-margin-range"
                  type="range"
                  min={0}
                  max={8}
                  step={1}
                  value={margin}
                  onChange={(e) => setMarginInput(e.target.value)}
                  className={RANGE_CLASS}
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">纠错级别</Label>
                <div className="grid grid-cols-4 gap-2">
                  {ERROR_LEVELS.map((level) => (
                    <button
                      key={level}
                      type="button"
                      aria-pressed={errorLevel === level}
                      onClick={() => setErrorLevel(level)}
                      className={`${SMALL_BUTTON_CLASS} font-mono ${
                        errorLevel === level
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border text-muted-foreground hover:border-foreground hover:text-foreground'
                      }`}
                    >
                      {level}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="qr-dark" className="text-xs">前景色</Label>
                  <input
                    id="qr-dark"
                    type="color"
                    value={darkColor}
                    onChange={(e) => setDarkColor(e.target.value)}
                    className="h-9 w-full cursor-pointer border border-input bg-transparent p-0.5"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="qr-light" className="text-xs">背景色</Label>
                  <input
                    id="qr-light"
                    type="color"
                    value={lightColor}
                    onChange={(e) => setLightColor(e.target.value)}
                    className="h-9 w-full cursor-pointer border border-input bg-transparent p-0.5"
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-3 pt-6">
              <div className="flex min-h-[208px] items-center justify-center border border-border bg-muted/20 p-4">
                <canvas
                  ref={canvasRef}
                  role="img"
                  aria-label="二维码预览"
                  className={previewReady ? 'block h-auto w-full max-w-[256px] [image-rendering:pixelated]' : 'hidden'}
                />
                {!previewReady && (
                  <div className="flex flex-col items-center gap-2 px-4 text-center">
                    <Icon icon="lucide:qr-code" className="size-10 text-muted-foreground/40" />
                    <p className="text-xs text-muted-foreground">
                      {empty ? '填写内容后实时生成' : genError ? '暂时无法预览' : '生成中…'}
                    </p>
                  </div>
                )}
              </div>

              {emptyHint && <p className="text-xs text-muted-foreground">{emptyHint}</p>}
              {genError && <p className="text-xs text-destructive">{genError}</p>}

              <div className="grid grid-cols-3 gap-2">
                <Button
                  className="h-9 gap-1 px-2 text-xs"
                  onClick={downloadPng}
                  disabled={empty || exporting}
                >
                  <Icon icon="lucide:download" className="size-3.5" />
                  下载 PNG
                </Button>
                <Button
                  variant="outline"
                  className="h-9 gap-1 px-2 text-xs"
                  onClick={downloadSvg}
                  disabled={empty || exporting}
                >
                  <Icon icon="lucide:download" className="size-3.5" />
                  下载 SVG
                </Button>
                <Button
                  variant="outline"
                  className="h-9 gap-1 px-2 text-xs"
                  onClick={copyContent}
                  disabled={empty}
                >
                  <Icon icon={copyState === 'copied' ? 'lucide:check' : 'lucide:copy'} className="size-3.5" />
                  {copyState === 'copied' ? '已复制' : copyState === 'error' ? '复制失败' : '复制内容'}
                </Button>
              </div>

              <p className="text-xs text-muted-foreground">PNG 按 {size} × {size} 像素导出，SVG 为矢量图</p>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === 'recognize' && (
        <div role="tabpanel" id="qr-panel-recognize" aria-labelledby="qr-tab-recognize" className="space-y-4">
          <Card>
            <CardContent className="space-y-3 pt-6">
              <Label htmlFor="qr-file" className="text-xs">识别图片</Label>
              <input
                ref={fileInputRef}
                id="qr-file"
                type="file"
                accept="image/*"
                onChange={handleFile}
                className="sr-only"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
                }}
                onDrop={handleDrop}
                disabled={recognizing}
                aria-label="选择或拖入二维码图片"
                className={`flex w-full flex-col items-center justify-center gap-2 border border-dashed px-4 py-8 text-center transition-colors duration-75 focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60 ${
                  dragOver ? 'border-primary bg-primary/5' : 'border-border bg-muted/20 hover:border-foreground'
                }`}
              >
                {recognizing ? (
                  <Spinner className="size-6 text-primary" />
                ) : (
                  <Icon icon="lucide:upload" className="size-6 text-muted-foreground" />
                )}
                <span className="text-sm">{recognizing ? '识别中…' : '选择图片，或拖到这里'}</span>
                <span className="text-xs text-muted-foreground">支持 Ctrl/⌘ + V 粘贴截图</span>
                <span className="text-xs text-muted-foreground">单张不超过 50MB，多码图片只显示第一个</span>
              </button>
            </CardContent>
          </Card>

          {(imageUrl || scanError) && (
            <Card>
              <CardContent className="space-y-3 pt-6">
                {imageUrl && (
                  <img
                    src={imageUrl}
                    alt="待识别的图片"
                    className="max-h-56 w-full border border-border bg-muted/20 object-contain"
                  />
                )}

                {recognizing && (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Spinner className="size-4" />
                    正在读取二维码…
                  </p>
                )}

                {!recognizing && scanResult && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="border border-border px-1.5 py-0.5 text-xs text-muted-foreground">
                        {resultUrl ? '网址' : '纯文本'}
                      </span>
                      <span className="text-xs text-muted-foreground">多码图片只显示第一个</span>
                    </div>
                    <div className="max-h-40 overflow-auto border border-border bg-muted/20 p-3">
                      {resultUrl ? (
                        <a
                          href={resultUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="break-all font-mono text-sm underline underline-offset-4 hover:text-primary"
                        >
                          {scanResult}
                        </a>
                      ) : (
                        <p className="whitespace-pre-wrap break-all font-mono text-sm">{scanResult}</p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" onClick={copyResult}>
                        <Icon icon={resultCopied === 'copied' ? 'lucide:check' : 'lucide:copy'} className="size-3.5" />
                        {resultCopied === 'copied' ? '已复制' : resultCopied === 'error' ? '复制失败' : '复制内容'}
                      </Button>
                      <Button size="sm" variant="outline" onClick={openInGenerate}>
                        <Icon icon="lucide:qr-code" className="size-3.5" />
                        在生成页打开
                      </Button>
                    </div>
                  </div>
                )}

                {!recognizing && scanError && (
                  <p className="flex items-start gap-2 text-sm text-destructive">
                    <Icon icon="lucide:circle-alert" className="mt-0.5 size-4 shrink-0" />
                    <span>{scanError}</span>
                  </p>
                )}
              </CardContent>
            </Card>
          )}

          <p className="text-xs leading-relaxed text-muted-foreground">
            图片只在浏览器本地解码，不会上传。识别对模糊、反光、边缘被裁掉的二维码可能无效。
          </p>
        </div>
      )}
    </main>
  );
}
