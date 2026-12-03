'use client';

import { useCallback, useMemo, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { track } from '@/lib/track';

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]|[\u{20000}-\u{2ebef}]/gu;
const LATIN_WORD_RE = /[\p{Script=Latin}\p{M}]+(?:['’-][\p{Script=Latin}\p{M}]+)*/gu;
const PUNCT_RE = /\p{P}/gu;
const DIGIT_RE = /\p{Nd}/gu;

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 秒';
  const total = Math.max(1, Math.round(seconds));
  if (total < 60) return `${total} 秒`;
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (minutes < 60) return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分`;
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return restMinutes ? `${hours} 小时 ${restMinutes} 分` : `${hours} 小时`;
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

export default function WordCounterPage() {
  const [text, setText] = useState('');
  const [copied, setCopied] = useState(false);

  const stats = useMemo(() => {
    const totalChars = Array.from(text).length;
    const noSpaceChars = Array.from(text.replace(/\s/gu, '')).length;
    const chineseChars = text.match(CJK_RE)?.length ?? 0;
    const englishWords = text.match(LATIN_WORD_RE)?.length ?? 0;
    const digitCount = text.match(DIGIT_RE)?.length ?? 0;
    const punctuationCount = text.match(PUNCT_RE)?.length ?? 0;
    const paragraphs = text.trim() ? text.trim().split(/\n\s*\n/).filter((p) => p.trim()).length : 0;
    const lines = text.length === 0 ? 0 : text.split('\n').length;
    const sentences = text.split(/[。！？!?.\n]+/u).filter((s) => s.trim()).length;
    const readingUnits = chineseChars + englishWords + digitCount;

    return {
      totalChars,
      noSpaceChars,
      chineseChars,
      englishWords,
      digitCount,
      punctuationCount,
      paragraphs,
      lines,
      sentences,
      readingTime: formatDuration((readingUnits / 300) * 60),
      speakingTime: formatDuration((readingUnits / 240) * 60),
    };
  }, [text]);

  const metrics = [
    { label: '总字符（含空格）', value: stats.totalChars },
    { label: '不含空格字符', value: stats.noSpaceChars },
    { label: '中文字数', value: stats.chineseChars },
    { label: '英文单词数', value: stats.englishWords },
    { label: '数字个数', value: stats.digitCount },
    { label: '标点符号数', value: stats.punctuationCount },
    { label: '段落数', value: stats.paragraphs },
    { label: '行数', value: stats.lines },
    { label: '句数', value: stats.sentences },
    { label: '预计阅读时长', value: stats.readingTime, wide: true },
    { label: '预计口播时长', value: stats.speakingTime, wide: true },
  ];

  const report = useMemo(
    () =>
      [
        '字数统计',
        `总字符（含空格）：${stats.totalChars}`,
        `不含空格字符：${stats.noSpaceChars}`,
        `中文字数：${stats.chineseChars}`,
        `英文单词数：${stats.englishWords}`,
        `数字个数：${stats.digitCount}`,
        `标点符号数：${stats.punctuationCount}`,
        `段落数：${stats.paragraphs}`,
        `行数：${stats.lines}`,
        `句数：${stats.sentences}`,
        `预计阅读时长：${stats.readingTime}`,
        `预计口播时长：${stats.speakingTime}`,
      ].join('\n'),
    [stats],
  );

  const handleCopy = useCallback(async () => {
    if (!text.length) return;
    const ok = await copyText(report);
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
    track('使用工具', { 工具: '字数统计', 动作: '复制统计' });
  }, [report, text]);

  const handleClear = useCallback(() => {
    setText('');
    setCopied(false);
  }, []);

  return (
    <main className="w-full max-w-lg mx-auto px-4 py-6 space-y-4">
      <div className="flex items-center gap-2">
        <Icon icon="lucide:file-text" className="size-6 text-primary" />
        <h1 className="text-xl font-bold">字数统计</h1>
      </div>

      <Card>
        <CardContent className="space-y-3 pt-6">
          <div className="space-y-1.5">
            <Label htmlFor="wc-input" className="text-xs">文本内容</Label>
            <Textarea
              id="wc-input"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={10}
              placeholder="在这里输入或粘贴文字，统计结果会实时更新"
              className="min-h-[220px] resize-y leading-relaxed"
            />
          </div>
          <div className="flex gap-2">
            <Button className="flex-1" onClick={handleCopy} disabled={!text.length}>
              <Icon icon={copied ? 'lucide:check' : 'lucide:copy'} className="size-4" />
              {copied ? '已复制' : '复制统计'}
            </Button>
            <Button variant="outline" onClick={handleClear} disabled={!text.length}>
              <Icon icon="lucide:trash-2" className="size-4" />
              清空
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">内容只在浏览器本地处理，不会上传</p>
        </CardContent>
      </Card>

      {text.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center">
            <Icon icon="lucide:text-cursor-input" className="mx-auto size-8 text-muted-foreground" />
            <p className="mt-2 text-sm text-muted-foreground">输入文字后，这里会显示字符、词数、句数和时长统计</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {metrics.map((m) => (
            <div
              key={m.label}
              className={`border border-border bg-card px-3 py-2.5 ${m.wide ? 'col-span-2 sm:col-span-3' : ''}`}
            >
              <div className="text-[11px] leading-tight text-muted-foreground">{m.label}</div>
              <div className="mt-1 font-mono text-lg tabular-nums break-words">{m.value}</div>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
