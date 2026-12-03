'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { track } from '@/lib/track';

type ParseResult = { ok: true; ms: number } | { ok: false; error: string };

type SingleResult =
  | {
      ok: true;
      ms: number;
      seconds: number;
      local: string;
      iso: string;
      utc: string;
      relative: string;
    }
  | { ok: false; error: string };

interface BatchResult {
  input: string;
  ok: boolean;
  text: string;
}

const MAX_BATCH_LINES = 200;
const LOCAL_DATE_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

const pad = (value: number, size = 2) => String(value).padStart(size, '0');

function formatLocal(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatUtc(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`;
}

function formatRelative(ms: number, now: number): string {
  const diff = now - ms;
  const abs = Math.abs(diff);
  const suffix = diff >= 0 ? '前' : '后';
  if (abs < 1000) return '刚刚';
  if (abs < 60_000) return `${Math.floor(abs / 1000)} 秒${suffix}`;
  if (abs < 3_600_000) return `${Math.floor(abs / 60_000)} 分钟${suffix}`;
  if (abs < 86_400_000) return `${Math.floor(abs / 3_600_000)} 小时${suffix}`;
  if (abs < 2_592_000_000) return `${Math.floor(abs / 86_400_000)} 天${suffix}`;
  if (abs < 31_536_000_000) return `${Math.floor(abs / 2_592_000_000)} 个月${suffix}`;
  return `${(abs / 31_536_000_000).toFixed(1)} 年${suffix}`;
}

function parseTimestamp(raw: string): ParseResult {
  const text = raw.trim();
  if (!text) return { ok: false, error: '请输入时间戳或日期时间' };

  const numeric = text.match(/^(-?)(\d+)$/);
  if (numeric) {
    const negative = numeric[1] === '-';
    const digits = numeric[2];
    let ms: number;
    if (digits.length === 13) {
      ms = Number(text);
    } else if (digits.length === 10) {
      ms = Number(text) * 1000;
    } else if (text === '0') {
      ms = 0;
    } else if (negative && digits.length <= 9) {
      // 1970 年以前的秒级时间戳是负数，位数不足 10 位
      ms = Number(text) * 1000;
    } else if (negative && digits.length <= 12) {
      // 1970 年前后的毫秒级时间戳也是负数，11-12 位按毫秒处理
      ms = Number(text);
    } else {
      return {
        ok: false,
        error: `时间戳位数不对：当前 ${digits.length} 位，秒级请用 10 位，毫秒级请用 13 位`,
      };
    }
    const date = new Date(ms);
    if (!Number.isFinite(ms) || Number.isNaN(date.getTime())) {
      return { ok: false, error: '时间戳超出可表示范围' };
    }
    return { ok: true, ms };
  }

  const localMatch = text.match(LOCAL_DATE_RE);
  if (localMatch) {
    const year = Number(localMatch[1]);
    const month = Number(localMatch[2]);
    const day = Number(localMatch[3]);
    const hour = localMatch[4] ? Number(localMatch[4]) : 0;
    const minute = localMatch[5] ? Number(localMatch[5]) : 0;
    const second = localMatch[6] ? Number(localMatch[6]) : 0;
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
      return { ok: false, error: '日期或时间超出有效范围' };
    }
    const date = new Date(0);
    date.setFullYear(year, month - 1, day);
    date.setHours(hour, minute, second, 0);
    if (
      date.getFullYear() !== year ||
      date.getMonth() !== month - 1 ||
      date.getDate() !== day ||
      date.getHours() !== hour ||
      date.getMinutes() !== minute ||
      date.getSeconds() !== second
    ) {
      return { ok: false, error: '日期不存在，请检查月份和日期' };
    }
    return { ok: true, ms: date.getTime() };
  }

  const ms = Date.parse(text);
  if (Number.isNaN(ms)) {
    return {
      ok: false,
      error: '无法识别，请输入 10 位秒、13 位毫秒或日期时间（如 2026-12-03 12:00:00）',
    };
  }
  return { ok: true, ms };
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 继续走兜底 */
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export default function TimestampPage() {
  const [now, setNow] = useState<number | null>(null);
  const [input, setInput] = useState('');
  const [copied, setCopied] = useState(false);
  const [batchInput, setBatchInput] = useState('');
  const [batchResults, setBatchResults] = useState<BatchResult[]>([]);
  const [batchError, setBatchError] = useState('');
  const [batchCopied, setBatchCopied] = useState(false);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const nowMs = now ?? Date.now();

  const single = useMemo<SingleResult | null>(() => {
    const raw = input.trim();
    if (!raw) return null;
    const parsed = parseTimestamp(raw);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    return {
      ok: true,
      ms: parsed.ms,
      seconds: Math.floor(parsed.ms / 1000),
      local: formatLocal(parsed.ms),
      iso: new Date(parsed.ms).toISOString(),
      utc: formatUtc(parsed.ms),
      relative: formatRelative(parsed.ms, nowMs),
    };
  }, [input, nowMs]);

  const singleReport = useMemo(() => {
    if (!single || !single.ok) return '';
    return [
      `输入：${input.trim()}`,
      `Unix 秒：${single.seconds}`,
      `Unix 毫秒：${single.ms}`,
      `本地时间：${single.local}`,
      `ISO 8601：${single.iso}`,
      `UTC：${single.utc}`,
      `相对现在：${single.relative}`,
    ].join('\n');
  }, [input, single]);

  const handleCopySingle = useCallback(async () => {
    if (!singleReport) return;
    const ok = await copyText(singleReport);
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
    track('使用工具', { 工具: '时间戳转换', 动作: '复制单条' });
  }, [singleReport]);

  const handleBatch = useCallback(() => {
    const lines = batchInput
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (lines.length === 0) {
      setBatchResults([]);
      setBatchError('请先输入至少一行时间戳');
      return;
    }
    if (lines.length > MAX_BATCH_LINES) {
      setBatchResults([]);
      setBatchError(`最多支持 ${MAX_BATCH_LINES} 行，当前有 ${lines.length} 行`);
      return;
    }
    const results: BatchResult[] = lines.map((line) => {
      const parsed = parseTimestamp(line);
      if (!parsed.ok) return { input: line, ok: false, text: parsed.error };
      return {
        input: line,
        ok: true,
        text: `${formatLocal(parsed.ms)} / ${new Date(parsed.ms).toISOString()}`,
      };
    });
    setBatchResults(results);
    setBatchError('');
    if (results.some((item) => item.ok)) {
      track('使用工具', { 工具: '时间戳转换', 动作: '批量转换', 行数: lines.length });
    }
  }, [batchInput]);

  const handleCopyBatch = useCallback(async () => {
    if (!batchResults.length) return;
    const text = batchResults
      .map((item) => `${item.input} → ${item.ok ? item.text : `错误：${item.text}`}`)
      .join('\n');
    const ok = await copyText(text);
    if (!ok) return;
    setBatchCopied(true);
    window.setTimeout(() => setBatchCopied(false), 1500);
    track('使用工具', { 工具: '时间戳转换', 动作: '复制批量结果' });
  }, [batchResults]);

  const clockRows = [
    { label: 'Unix 秒', value: now === null ? '—' : String(Math.floor(now / 1000)) },
    { label: 'Unix 毫秒', value: now === null ? '—' : String(now) },
    { label: '本地时间', value: now === null ? '—' : formatLocal(now) },
    { label: 'ISO 8601', value: now === null ? '—' : new Date(now).toISOString() },
    { label: 'UTC', value: now === null ? '—' : formatUtc(now) },
  ];

  return (
    <main className="w-full max-w-lg mx-auto px-4 py-6 space-y-4">
      <div className="flex items-center gap-2">
        <Icon icon="lucide:clock" className="size-6 text-primary" />
        <h1 className="text-xl font-bold">时间戳转换</h1>
      </div>

      <Card>
        <CardContent className="space-y-2 pt-6">
          <div className="flex items-center gap-2 pb-1">
            <span className="size-2 bg-primary" />
            <span className="text-xs text-muted-foreground">当前时间（每秒刷新）</span>
          </div>
          {clockRows.map((row) => (
            <div key={row.label} className="flex items-baseline justify-between gap-3">
              <span className="shrink-0 text-xs text-muted-foreground">{row.label}</span>
              <span className="min-w-0 text-right font-mono text-xs break-all tabular-nums">{row.value}</span>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 pt-6">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="ts-input" className="text-xs">时间戳或日期时间</Label>
              <Button size="xs" variant="ghost" onClick={() => setInput(String(Date.now()))}>
                填入当前毫秒
              </Button>
            </div>
            <Input
              id="ts-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="1764763200 / 1764763200000 / 2026-12-03 12:00:00"
              spellCheck={false}
              autoComplete="off"
            />
            <p className="text-[11px] text-muted-foreground">自动识别 10 位秒、13 位毫秒和常见日期格式</p>
          </div>

          {single && !single.ok && (
            <p role="alert" className="text-xs text-destructive">{single.error}</p>
          )}

          {single && single.ok && (
            <div className="space-y-2 border border-border bg-background p-3">
              {[
                { label: 'Unix 秒', value: String(single.seconds) },
                { label: 'Unix 毫秒', value: String(single.ms) },
                { label: '本地时间', value: single.local },
                { label: 'ISO 8601', value: single.iso },
                { label: 'UTC', value: single.utc },
                { label: '相对现在', value: single.relative },
              ].map((row) => (
                <div key={row.label} className="flex items-start justify-between gap-3">
                  <span className="shrink-0 text-xs text-muted-foreground">{row.label}</span>
                  <span className="min-w-0 text-right font-mono text-xs break-all">{row.value}</span>
                </div>
              ))}
              <Button className="w-full" variant="outline" onClick={handleCopySingle}>
                <Icon icon={copied ? 'lucide:check' : 'lucide:copy'} className="size-4" />
                {copied ? '已复制' : '复制结果'}
              </Button>
            </div>
          )}

          {!input.trim() && (
            <p className="text-xs text-muted-foreground">输入后自动换算，无需点击按钮</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 pt-6">
          <div className="space-y-1.5">
            <Label htmlFor="ts-batch" className="text-xs">批量转换（每行一个，最多 {MAX_BATCH_LINES} 行）</Label>
            <Textarea
              id="ts-batch"
              value={batchInput}
              onChange={(e) => setBatchInput(e.target.value)}
              rows={6}
              placeholder={'1764763200\n1764763200000\n2026-12-03T12:00:00+08:00'}
              spellCheck={false}
              className="min-h-[130px] resize-y text-xs leading-relaxed"
            />
          </div>
          <div className="flex gap-2">
            <Button className="flex-1" onClick={handleBatch}>
              <Icon icon="lucide:list-checks" className="size-4" />
              批量转换
            </Button>
            <Button variant="outline" onClick={handleCopyBatch} disabled={!batchResults.length}>
              <Icon icon={batchCopied ? 'lucide:check' : 'lucide:copy'} className="size-4" />
              {batchCopied ? '已复制' : '复制全部'}
            </Button>
          </div>

          {batchError && (
            <p role="alert" className="text-xs text-destructive">{batchError}</p>
          )}

          {batchResults.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] text-muted-foreground">
                共 {batchResults.length} 行，成功 {batchResults.filter((item) => item.ok).length} 行
              </p>
              <div className="max-h-[420px] overflow-auto border border-border bg-background p-2 font-mono text-[11px] leading-relaxed">
                {batchResults.map((item, index) => (
                  <div key={`${index}-${item.input}`} className="border-b border-border/60 py-1 break-all last:border-0">
                    <span className="text-muted-foreground">{item.input} → </span>
                    <span className={item.ok ? '' : 'text-destructive'}>{item.text}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <p className="text-xs text-muted-foreground">转换在浏览器本地完成，不会上传</p>
        </CardContent>
      </Card>
    </main>
  );
}
