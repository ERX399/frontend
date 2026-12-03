'use client';

import { useCallback, useMemo, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { track } from '@/lib/track';

const MAX_BYTES = 2 * 1024 * 1024;
const SAMPLE = `{
  "name": "像素工具箱",
  "version": "1.0.0",
  "private": true,
  "tags": ["json", "格式化", "本地处理"],
  "config": {
    "indent": 2,
    "sortKeys": true,
    "offline": true
  },
  "items": [
    { "id": 3, "title": "第三项" },
    { "id": 1, "title": "第一项" }
  ]
}`;

type Indent = '2' | '4' | 'tab';

const INDENT_OPTIONS: { value: Indent; label: string }[] = [
  { value: '2', label: '2 空格' },
  { value: '4', label: '4 空格' },
  { value: 'tab', label: 'Tab' },
];

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) sorted[key] = sortValue(source[key]);
    return sorted;
  }
  return value;
}

function describeJsonError(message: string, input: string): string {
  let position = -1;
  const positionMatch = message.match(/position\s+(\d+)/i);
  const lineColumnMatch = message.match(/line\s+(\d+)\s+column\s+(\d+)/i);

  if (positionMatch) {
    position = Number(positionMatch[1]);
  } else if (/unexpected end|end of json input|end of data/i.test(message)) {
    position = input.length;
  }

  let translated = 'JSON 解析失败，请检查语法';
  if (/unexpected end|end of json input|end of data/i.test(message)) {
    translated = 'JSON 内容不完整，可能缺少右括号、引号或值';
  } else if (/expected double-quoted property name|expected property name/i.test(message)) {
    translated = '对象的键名必须用双引号包裹';
  } else if (/expected ':'/i.test(message)) {
    translated = '键名后面缺少冒号';
  } else if (/expected ',' or '}'/i.test(message)) {
    translated = '对象成员之间缺少逗号，或缺少右花括号';
  } else if (/expected ',' or ']'/i.test(message)) {
    translated = '数组元素之间缺少逗号，或缺少右方括号';
  } else if (/bad control character/i.test(message)) {
    translated = '字符串里有未转义的控制字符，例如换行';
  } else if (/bad escaped character|bad unicode escape/i.test(message)) {
    translated = '字符串里有无效的转义字符';
  } else if (/after json|non-whitespace character/i.test(message)) {
    translated = 'JSON 结束后还有多余内容';
  } else if (/unterminated string/i.test(message)) {
    translated = '字符串缺少结束的双引号';
  } else if (/unexpected token|unexpected string|unexpected number/i.test(message)) {
    translated = 'JSON 语法错误，附近有无法解析的字符';
  } else if (/expected digit|exponent part/i.test(message)) {
    translated = '数字格式不合法';
  }

  if (lineColumnMatch && position < 0) {
    return `${translated}（第 ${lineColumnMatch[1]} 行，第 ${lineColumnMatch[2]} 列）`;
  }

  if (position >= 0) {
    const before = input.slice(0, position);
    const line = before.split('\n').length;
    const column = position - before.lastIndexOf('\n');
    return `${translated}（第 ${line} 行，第 ${column} 列）`;
  }

  return translated;
}

function unescapeText(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"')) {
    const value = JSON.parse(trimmed);
    if (typeof value !== 'string') throw new Error('不是字符串字面量');
    return value;
  }
  return trimmed.replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/g, (_, code: string) => {
    switch (code[0]) {
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      case 'b':
        return '\b';
      case 'f':
        return '\f';
      case 'u':
        return String.fromCharCode(parseInt(code.slice(1), 16));
      case 'x':
        return String.fromCharCode(parseInt(code.slice(1), 16));
      default:
        return code;
    }
  });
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

export default function JsonFormatterPage() {
  const [input, setInput] = useState('');
  const [output, setOutput] = useState('');
  const [indent, setIndent] = useState<Indent>('2');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const byteSize = useMemo(() => new Blob([input]).size, [input]);

  const readInput = useCallback((): string | null => {
    if (!input.trim()) {
      setError('请先输入 JSON 内容');
      return null;
    }
    if (byteSize > MAX_BYTES) {
      setError('内容超过约 2MB，为避免页面卡死已停止处理');
      return null;
    }
    return input;
  }, [byteSize, input]);

  const parseInput = useCallback((): unknown | undefined => {
    const source = readInput();
    if (source === null) return undefined;
    try {
      return JSON.parse(source);
    } catch (err) {
      setError(describeJsonError(err instanceof Error ? err.message : String(err), source));
      return undefined;
    }
  }, [readInput]);

  const indentText = indent === 'tab' ? '\t' : Number(indent);

  const handleFormat = useCallback(() => {
    const data = parseInput();
    if (data === undefined) return;
    setOutput(JSON.stringify(data, null, indentText));
    setError('');
    track('使用工具', { 工具: 'JSON 格式化', 动作: '美化' });
  }, [indentText, parseInput]);

  const handleMinify = useCallback(() => {
    const data = parseInput();
    if (data === undefined) return;
    setOutput(JSON.stringify(data));
    setError('');
    track('使用工具', { 工具: 'JSON 格式化', 动作: '压缩' });
  }, [parseInput]);

  const handleSort = useCallback(() => {
    const data = parseInput();
    if (data === undefined) return;
    setOutput(JSON.stringify(sortValue(data), null, indentText));
    setError('');
    track('使用工具', { 工具: 'JSON 格式化', 动作: '键名排序' });
  }, [indentText, parseInput]);

  const handleEscape = useCallback(() => {
    const source = readInput();
    if (source === null) return;
    setOutput(JSON.stringify(source));
    setError('');
    track('使用工具', { 工具: 'JSON 格式化', 动作: '转义' });
  }, [readInput]);

  const handleUnescape = useCallback(() => {
    const source = readInput();
    if (source === null) return;
    try {
      setOutput(unescapeText(source));
      setError('');
      track('使用工具', { 工具: 'JSON 格式化', 动作: '反转义' });
    } catch (err) {
      setError(describeJsonError(err instanceof Error ? err.message : String(err), source.trim()));
    }
  }, [readInput]);

  const handleSample = useCallback(() => {
    setInput(SAMPLE);
    setOutput('');
    setError('');
  }, []);

  const handleClear = useCallback(() => {
    setInput('');
    setOutput('');
    setError('');
    setCopied(false);
  }, []);

  const handleCopy = useCallback(async () => {
    if (!output) return;
    const ok = await copyText(output);
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
    track('使用工具', { 工具: 'JSON 格式化', 动作: '复制' });
  }, [output]);

  const handleDownload = useCallback(() => {
    if (!output) return;
    const blob = new Blob([output], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '格式化结果.json';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    track('使用工具', { 工具: 'JSON 格式化', 动作: '下载' });
  }, [output]);

  return (
    <main className="w-full max-w-lg mx-auto px-4 py-6 space-y-4">
      <div className="flex items-center gap-2">
        <Icon icon="lucide:braces" className="size-6 text-primary" />
        <h1 className="text-xl font-bold">JSON 格式化</h1>
      </div>

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="json-input" className="text-xs">输入 JSON</Label>
              <span className="font-mono text-[11px] text-muted-foreground">
                {(byteSize / 1024).toFixed(1)} KB
              </span>
            </div>
            <Textarea
              id="json-input"
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                if (error) setError('');
              }}
              rows={9}
              placeholder='{"name": "example", "tags": ["a", "b"]}'
              spellCheck={false}
              className="min-h-[200px] resize-y text-xs leading-relaxed"
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">缩进</Label>
            <div className="flex gap-1" role="group" aria-label="缩进方式">
              {INDENT_OPTIONS.map((opt) => (
                <Button
                  key={opt.value}
                  size="sm"
                  variant={indent === opt.value ? 'default' : 'outline'}
                  aria-pressed={indent === opt.value}
                  onClick={() => setIndent(opt.value)}
                  className="flex-1"
                >
                  {opt.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Button onClick={handleFormat}>
              <Icon icon="lucide:sparkles" className="size-4" />
              美化
            </Button>
            <Button variant="outline" onClick={handleMinify}>
              <Icon icon="lucide:minimize-2" className="size-4" />
              压缩单行
            </Button>
            <Button variant="outline" onClick={handleSort}>
              <Icon icon="lucide:arrow-down-a-z" className="size-4" />
              键名排序
            </Button>
            <Button variant="outline" onClick={handleEscape}>
              <Icon icon="lucide:quote" className="size-4" />
              字符串转义
            </Button>
            <Button variant="outline" onClick={handleUnescape}>
              <Icon icon="lucide:quote" className="size-4" />
              反转义
            </Button>
            <Button variant="outline" onClick={handleSample}>
              <Icon icon="lucide:file-json" className="size-4" />
              载入示例
            </Button>
          </div>

          {error && (
            <p role="alert" className="border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-xs leading-relaxed text-destructive">
              {error}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 pt-6">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="json-output" className="text-xs">处理结果</Label>
            <span className="font-mono text-[11px] text-muted-foreground">
              {output ? `${output.length.toLocaleString()} 字符` : '等待处理'}
            </span>
          </div>
          <Textarea
            id="json-output"
            value={output}
            readOnly
            rows={9}
            placeholder="结果会显示在这里"
            spellCheck={false}
            className="min-h-[200px] resize-y text-xs leading-relaxed"
          />
          <div className="flex flex-wrap gap-2">
            <Button className="flex-1" onClick={handleCopy} disabled={!output}>
              <Icon icon={copied ? 'lucide:check' : 'lucide:copy'} className="size-4" />
              {copied ? '已复制' : '复制'}
            </Button>
            <Button variant="outline" className="flex-1" onClick={handleDownload} disabled={!output}>
              <Icon icon="lucide:download" className="size-4" />
              下载 .json
            </Button>
            <Button variant="ghost" onClick={handleClear} disabled={!input && !output}>
              <Icon icon="lucide:trash-2" className="size-4" />
              清空
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">所有解析都在浏览器本地完成，内容不会上传</p>
        </CardContent>
      </Card>
    </main>
  );
}
