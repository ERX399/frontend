'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { track } from '@/lib/track';

const CHAR_SETS = {
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  lower: 'abcdefghijklmnopqrstuvwxyz',
  digits: '0123456789',
  symbols: '!@#$%^&*()-_=+[]{};:,.<>?/~|',
};

const AMBIGUOUS = new Set('0O1lI|'.split(''));

type CharKind = keyof typeof CHAR_SETS;
type Tab = 'password' | 'uuid';

const KIND_LABELS: Record<CharKind, string> = {
  upper: '大写字母 A-Z',
  lower: '小写字母 a-z',
  digits: '数字 0-9',
  symbols: '符号 !@#$',
};

function randomInt(max: number): number {
  if (max <= 1) return 0;
  const limit = Math.floor(0x100000000 / max) * max;
  const buffer = new Uint32Array(1);
  let value = 0;
  do {
    crypto.getRandomValues(buffer);
    value = buffer[0];
  } while (value >= limit);
  return value % max;
}

function buildPools(enabled: Record<CharKind, boolean>, excludeAmbiguous: boolean): string[] {
  return (Object.keys(CHAR_SETS) as CharKind[])
    .filter((kind) => enabled[kind])
    .map((kind) => {
      const chars = CHAR_SETS[kind];
      return excludeAmbiguous ? chars.split('').filter((c) => !AMBIGUOUS.has(c)).join('') : chars;
    })
    .filter((pool) => pool.length > 0);
}

function makePassword(pools: string[], length: number): string {
  const all = pools.join('');
  const chars: string[] = [];
  // 每个选中的字符集至少取一个，再随机补足并打乱
  for (const pool of pools) {
    if (chars.length >= length) break;
    chars.push(pool[randomInt(pool.length)]);
  }
  while (chars.length < length) chars.push(all[randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function makeUuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function strengthOf(bits: number): { label: string; bar: string } {
  if (bits < 40) return { label: '弱', bar: 'bg-destructive' };
  if (bits < 60) return { label: '中', bar: 'bg-secondary' };
  if (bits < 80) return { label: '强', bar: 'bg-primary' };
  return { label: '极强', bar: 'bg-primary' };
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

export default function PasswordGeneratorPage() {
  const [tab, setTab] = useState<Tab>('password');

  const [length, setLength] = useState(16);
  const [lengthText, setLengthText] = useState('16');
  const [enabled, setEnabled] = useState<Record<CharKind, boolean>>({
    upper: true,
    lower: true,
    digits: true,
    symbols: true,
  });
  const [excludeAmbiguous, setExcludeAmbiguous] = useState(false);
  const [count, setCount] = useState(5);
  const [passwords, setPasswords] = useState<string[]>([]);
  const [passwordError, setPasswordError] = useState('');

  const [uuidCount, setUuidCount] = useState(5);
  const [uuids, setUuids] = useState<string[]>([]);

  const [copiedKey, setCopiedKey] = useState('');
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const pools = useMemo(() => buildPools(enabled, excludeAmbiguous), [enabled, excludeAmbiguous]);
  const poolSize = pools.reduce((sum, pool) => sum + pool.length, 0);
  const bits = poolSize > 0 ? length * Math.log2(poolSize) : 0;
  const strength = strengthOf(bits);
  const barWidth = Math.min(100, Math.round((bits / 100) * 100));

  const markCopied = useCallback((key: string) => {
    setCopiedKey(key);
    if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedKey(''), 1500);
  }, []);

  const applyLength = useCallback((value: number) => {
    const next = Math.min(64, Math.max(4, Math.floor(Number.isFinite(value) ? value : 16)));
    setLength(next);
    setLengthText(String(next));
  }, []);

  const handleLengthText = useCallback((raw: string) => {
    setLengthText(raw);
    const value = Number(raw);
    if (raw.trim() !== '' && Number.isFinite(value) && value >= 4 && value <= 64) {
      setLength(Math.floor(value));
    }
  }, []);

  const generatePasswords = useCallback(() => {
    if (pools.length === 0) {
      setPasswordError('至少选择一类字符');
      return;
    }
    const next = Array.from({ length: count }, () => makePassword(pools, length));
    setPasswords(next);
    setPasswordError('');
    track('使用工具', { 工具: '密码生成', 动作: '生成密码' });
  }, [count, length, pools]);

  const generateUuids = useCallback(() => {
    setUuids(Array.from({ length: uuidCount }, () => makeUuid()));
    track('使用工具', { 工具: '密码生成', 动作: '生成UUID' });
  }, [uuidCount]);

  const copyOne = useCallback(
    async (value: string, key: string) => {
      const ok = await copyText(value);
      if (!ok) return;
      markCopied(key);
      track('使用工具', { 工具: '密码生成', 动作: '复制单条' });
    },
    [markCopied],
  );

  const copyAllPasswords = useCallback(async () => {
    if (!passwords.length) return;
    const ok = await copyText(passwords.join('\n'));
    if (!ok) return;
    markCopied('password-all');
    track('使用工具', { 工具: '密码生成', 动作: '复制全部密码' });
  }, [markCopied, passwords]);

  const copyAllUuids = useCallback(async () => {
    if (!uuids.length) return;
    const ok = await copyText(uuids.join('\n'));
    if (!ok) return;
    markCopied('uuid-all');
    track('使用工具', { 工具: '密码生成', 动作: '复制全部UUID' });
  }, [markCopied, uuids]);

  return (
    <main className="w-full max-w-lg mx-auto px-4 py-6 space-y-4">
      <div className="flex items-center gap-2">
        <Icon icon="lucide:key-round" className="size-6 text-primary" />
        <h1 className="text-xl font-bold">随机密码</h1>
      </div>

      <div role="tablist" aria-label="生成类型" className="flex gap-1">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'password'}
          onClick={() => setTab('password')}
          className={`h-9 flex-1 border text-sm font-medium transition-colors duration-75 focus-visible:outline-2 focus-visible:outline-ring ${
            tab === 'password'
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border bg-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          随机密码
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'uuid'}
          onClick={() => setTab('uuid')}
          className={`h-9 flex-1 border text-sm font-medium transition-colors duration-75 focus-visible:outline-2 focus-visible:outline-ring ${
            tab === 'uuid'
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border bg-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          UUID v4
        </button>
      </div>

      {tab === 'password' ? (
        <>
          <Card>
            <CardContent className="space-y-4 pt-6">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="pwd-length" className="text-xs">密码长度</Label>
                  <div className="flex items-center gap-2">
                    <Label htmlFor="pwd-length-number" className="sr-only">密码长度数值</Label>
                    <Input
                      id="pwd-length-number"
                      type="number"
                      min={4}
                      max={64}
                      value={lengthText}
                      onChange={(e) => handleLengthText(e.target.value)}
                      onBlur={() => applyLength(Number(lengthText))}
                      className="h-7 w-16 px-1.5 text-center text-xs"
                    />
                  </div>
                </div>
                <input
                  id="pwd-length"
                  type="range"
                  min={4}
                  max={64}
                  step={1}
                  value={length}
                  onChange={(e) => applyLength(Number(e.target.value))}
                  className="h-2 w-full cursor-pointer appearance-none rounded-full bg-muted accent-primary [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary"
                />
              </div>

              <div className="space-y-2">
                {(Object.keys(CHAR_SETS) as CharKind[]).map((kind) => (
                  <div key={kind} className="flex items-center justify-between gap-3">
                    <Label htmlFor={`pwd-${kind}`} className="text-xs font-normal">
                      {KIND_LABELS[kind]}
                    </Label>
                    <Switch
                      id={`pwd-${kind}`}
                      checked={enabled[kind]}
                      onCheckedChange={(checked) =>
                        setEnabled((prev) => ({ ...prev, [kind]: checked }))
                      }
                    />
                  </div>
                ))}
                <div className="flex items-center justify-between gap-3 border-t border-border pt-2">
                  <Label htmlFor="pwd-exclude" className="text-xs font-normal">
                    排除易混淆字符（0 O 1 l I |）
                  </Label>
                  <Switch
                    id="pwd-exclude"
                    checked={excludeAmbiguous}
                    onCheckedChange={setExcludeAmbiguous}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="pwd-count" className="text-xs">生成数量（1-50）</Label>
                <Input
                  id="pwd-count"
                  type="number"
                  min={1}
                  max={50}
                  value={count}
                  onChange={(e) => {
                    const value = e.target.valueAsNumber;
                    if (Number.isFinite(value)) {
                      setCount(Math.min(50, Math.max(1, Math.floor(value))));
                    }
                  }}
                  onBlur={(e) => {
                    const value = e.target.valueAsNumber;
                    setCount(Number.isFinite(value) ? Math.min(50, Math.max(1, Math.floor(value))) : 1);
                  }}
                  className="h-8"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">强度</span>
                  <span className="font-medium">
                    {strength.label} · {bits.toFixed(1)} bits
                  </span>
                </div>
                <div className="h-1.5 w-full bg-muted" aria-hidden="true">
                  <div className={`h-full transition-all duration-150 ${strength.bar}`} style={{ width: `${barWidth}%` }} />
                </div>
                <p className="text-[11px] text-muted-foreground">
                  按字符集大小 {poolSize} 与长度 {length} 估算
                </p>
              </div>

              {passwordError && <p role="alert" className="text-xs text-destructive">{passwordError}</p>}

              <Button className="w-full" onClick={generatePasswords}>
                <Icon icon="lucide:dices" className="size-4" />
                生成 {count} 条密码
              </Button>
              <p className="text-xs text-muted-foreground">密码在浏览器本地生成，不会上传</p>
            </CardContent>
          </Card>

          {passwords.length > 0 && (
            <Card>
              <CardContent className="space-y-2 pt-6">
                {passwords.map((password, index) => (
                  <div
                    key={`${index}-${password}`}
                    className="flex items-center gap-2 border border-border bg-background px-2 py-1.5"
                  >
                    <code className="min-w-0 flex-1 break-all font-mono text-xs">{password}</code>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`复制第 ${index + 1} 条密码`}
                      onClick={() => copyOne(password, `password-${index}`)}
                    >
                      <Icon
                        icon={copiedKey === `password-${index}` ? 'lucide:check' : 'lucide:copy'}
                        className="size-3.5"
                      />
                    </Button>
                  </div>
                ))}
                <Button className="w-full" variant="outline" onClick={copyAllPasswords}>
                  <Icon icon={copiedKey === 'password-all' ? 'lucide:check' : 'lucide:copy'} className="size-4" />
                  {copiedKey === 'password-all' ? '已复制全部' : '全部复制'}
                </Button>
              </CardContent>
            </Card>
          )}
        </>
      ) : (
        <>
          <Card>
            <CardContent className="space-y-4 pt-6">
              <div className="space-y-1.5">
                <Label htmlFor="uuid-count" className="text-xs">生成数量（1-50）</Label>
                <Input
                  id="uuid-count"
                  type="number"
                  min={1}
                  max={50}
                  value={uuidCount}
                  onChange={(e) => {
                    const value = e.target.valueAsNumber;
                    if (Number.isFinite(value)) {
                      setUuidCount(Math.min(50, Math.max(1, Math.floor(value))));
                    }
                  }}
                  onBlur={(e) => {
                    const value = e.target.valueAsNumber;
                    setUuidCount(Number.isFinite(value) ? Math.min(50, Math.max(1, Math.floor(value))) : 1);
                  }}
                  className="h-8"
                />
              </div>
              <Button className="w-full" onClick={generateUuids}>
                <Icon icon="lucide:dices" className="size-4" />
                生成 {uuidCount} 个 UUID
              </Button>
              <p className="text-xs text-muted-foreground">UUID 在浏览器本地生成，不会上传</p>
            </CardContent>
          </Card>

          {uuids.length > 0 && (
            <Card>
              <CardContent className="space-y-2 pt-6">
                {uuids.map((uuid, index) => (
                  <div
                    key={`${index}-${uuid}`}
                    className="flex items-center gap-2 border border-border bg-background px-2 py-1.5"
                  >
                    <code className="min-w-0 flex-1 break-all font-mono text-xs">{uuid}</code>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`复制第 ${index + 1} 个 UUID`}
                      onClick={() => copyOne(uuid, `uuid-${index}`)}
                    >
                      <Icon
                        icon={copiedKey === `uuid-${index}` ? 'lucide:check' : 'lucide:copy'}
                        className="size-3.5"
                      />
                    </Button>
                  </div>
                ))}
                <Button className="w-full" variant="outline" onClick={copyAllUuids}>
                  <Icon icon={copiedKey === 'uuid-all' ? 'lucide:check' : 'lucide:copy'} className="size-4" />
                  {copiedKey === 'uuid-all' ? '已复制全部' : '全部复制'}
                </Button>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </main>
  );
}
