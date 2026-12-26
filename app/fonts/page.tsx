import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Icon } from '@/components/ui/icon';
import {
  FONT_ROLES,
  SYSTEM_FONT_CANDIDATES,
  ensureAllWebFonts,
  getAvailableSystemFonts,
  type FontRole,
} from '@/lib/fonts';

const WEB_FONTS: Array<{
  role: FontRole;
  name: string;
  pkg: string;
  usage: string;
  stack: string;
}> = [
  {
    role: 'sans',
    name: 'Inter Variable',
    pkg: '@fontsource-variable/inter',
    usage: '正文无衬线',
    stack: "'Inter Variable', var(--font-sans-system)",
  },
  {
    role: 'heading',
    name: 'Lora Variable',
    pkg: '@fontsource-variable/lora',
    usage: '标题与按钮衬线',
    stack: "'Lora Variable', var(--font-heading-system)",
  },
];

const ROLE_META: Record<
  FontRole,
  { title: string; usage: string; cssVar: string; fallback?: string }
> = {
  sans: {
    title: '正文',
    usage: '全站默认无衬线',
    cssVar: 'var(--font-inter-sans)',
    fallback: 'Inter Variable',
  },
  heading: {
    title: '标题',
    usage: '标题与按钮衬线',
    cssVar: 'var(--font-heading-family)',
    fallback: 'Lora Variable',
  },
  mono: {
    title: '等宽',
    usage: '代码、表格与标识',
    cssVar: 'var(--font-geist-mono)',
  },
  display: {
    title: '小标题',
    usage: '小标题与 Toast 提示',
    cssVar: 'var(--font-geist-sans)',
  },
};

function FontSample() {
  return (
    <div className="space-y-2">
      <p className="text-2xl font-bold leading-snug">从零搭建一个自托管博客</p>
      <p className="text-base leading-relaxed">
        Protect What You Love. 从技术博客到实用在线工具，这里记录前端、后端与基础设施的技术探索。
      </p>
      <p className="text-base leading-relaxed">
        中文标点：，。！？；：“”‘’（）《》——…… 数字 0123456789 英文 Handgloves WARP Cloudflare
      </p>
      <p className="text-sm leading-relaxed">
        const build = &quot;2026-12-27&quot;; function greet(name: string) {'{ return `Hello, ${name}`; }'}
      </p>
      <p className="text-sm leading-relaxed">
        <strong className="font-bold">加粗强调</strong> · <span className="font-medium">中等字重</span> · 发现新版本 · 确定并立即刷新
      </p>
    </div>
  );
}

export default function FontsPage() {
  const [available, setAvailable] = useState<Record<FontRole, string[]> | null>(null);
  const [webFontsReady, setWebFontsReady] = useState(false);
  const [webFontsFailed, setWebFontsFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const snapshot = Object.fromEntries(
      FONT_ROLES.map((role) => [role, getAvailableSystemFonts(role)]),
    ) as Record<FontRole, string[]>;
    setAvailable(snapshot);
    ensureAllWebFonts()
      .then(() => {
        if (!cancelled) setWebFontsReady(true);
      })
      .catch(() => {
        if (!cancelled) setWebFontsFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="container mx-auto max-w-6xl px-4 py-8">
      <article className="mx-auto max-w-4xl">
        <header className="border-b border-border pb-6">
          <div className="mb-3 flex items-center gap-2 font-mono text-xs text-muted-foreground">
            <Link
              to="/stack"
              className="inline-flex items-center gap-1 underline decoration-border underline-offset-4 hover:text-foreground"
            >
              <Icon icon="lucide:arrow-left" className="size-3" />
              技术栈
            </Link>
          </div>
          <h1 className="text-3xl font-bold tracking-tight">字体展示</h1>
          <p className="mt-3 text-base leading-relaxed text-muted-foreground">
            全站优先使用访问设备自带的系统字体：每类角色按候选顺序匹配，未命中候选时由浏览器用其他可用字体代替；
            只有正文或标题完全没有可用系统候选时，最后才回退下载对应网页字体。等宽与小标题不下载网页字体。
            本页为了对比全部字体，会加载两套网页字体；其他页面仍按需加载。
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2 font-mono text-xs text-muted-foreground">
            <span className="border border-border px-2 py-1">2 套网页字体</span>
            <span className="border border-border px-2 py-1">4 类系统字体候选</span>
            <span className="border border-border px-2 py-1">
              {webFontsFailed
                ? '网页字体加载失败'
                : webFontsReady
                  ? '网页字体已全部加载'
                  : '网页字体加载中…'}
            </span>
          </div>
        </header>

        <section className="mt-8" aria-labelledby="webfonts-title">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="webfonts-title" className="text-xl font-bold">
              两套网页字体
            </h2>
            <span className="font-mono text-xs text-muted-foreground">最终回退 · 强制预览</span>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            两套都是拉丁字体，只包含英文、数字和符号；中文没有字形，会回退到设备上的系统字体。仅在系统候选全部未命中时最后下载。
          </p>

          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            {WEB_FONTS.map((font) => (
              <article key={font.role} className="flex flex-col border border-border bg-card p-4 sm:p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-mono text-sm font-semibold">{font.name}</h3>
                    <p className="mt-1 font-mono text-[0.625rem] text-muted-foreground">{font.pkg}</p>
                  </div>
                  <span className="shrink-0 border border-border px-1.5 py-0.5 font-mono text-[0.625rem] text-muted-foreground">
                    {font.usage}
                  </span>
                </div>

                <div
                  className="mt-4 border-t border-border pt-4"
                  style={{ fontFamily: font.stack }}
                >
                  <FontSample />
                </div>

                <p className="mt-4 border-t border-border pt-2 font-mono text-[0.625rem] text-muted-foreground">
                  {font.stack}
                </p>
              </article>
            ))}
          </div>
        </section>

        <section className="mt-10" aria-labelledby="system-fonts-title">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="system-fonts-title" className="text-xl font-bold">
              系统字体与当前命中
            </h2>
            <span className="font-mono text-xs text-muted-foreground">当前设备实时检测</span>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            每类角色按候选顺序检测，命中第一个可用字体即使用该字体；未命中候选时由浏览器用其他可用字体代替。
            下面用统一文案展示实际渲染效果和全部候选的检测结果。
          </p>

          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            {FONT_ROLES.map((role) => {
              const meta = ROLE_META[role];
              const detected = available ? available[role] : null;
              return (
                <article key={role} className="flex flex-col border border-border bg-card p-4 sm:p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold">{meta.title}</h3>
                      <p className="mt-1 text-xs text-muted-foreground">{meta.usage}</p>
                    </div>
                    <span className="shrink-0 border border-border px-1.5 py-0.5 font-mono text-[0.625rem] text-muted-foreground">
                      {meta.cssVar}
                    </span>
                  </div>

                  <div
                    className="mt-4 border-y border-border py-4"
                    style={{ fontFamily: meta.cssVar }}
                  >
                    <FontSample />
                  </div>

                  <p className="mt-3 text-xs text-muted-foreground">
                    {detected === null
                      ? '检测中…'
                      : detected.length > 0
                        ? `当前命中：${detected[0]}`
                        : meta.fallback
                          ? `未检测到系统候选，最终回退下载 ${meta.fallback}`
                          : '未检测到候选字体，由浏览器用其他可用字体代替'}
                  </p>

                  <ul className="mt-3 flex flex-wrap gap-1.5" aria-label={`${meta.title}系统字体候选`}>
                    {SYSTEM_FONT_CANDIDATES[role].map((name) => {
                      const ok = detected ? detected.includes(name) : false;
                      return (
                        <li
                          key={name}
                          className={
                            'inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[0.625rem] ' +
                            (ok
                              ? 'border-primary/60 text-foreground'
                              : 'border-border text-muted-foreground/60')
                          }
                        >
                          <Icon icon={ok ? 'lucide:check' : 'lucide:x'} className="size-2.5" />
                          {name}
                          <span className="sr-only">{ok ? '可用' : '未检测到'}</span>
                        </li>
                      );
                    })}
                  </ul>
                </article>
              );
            })}
          </div>
        </section>

        <footer className="mt-10 border-t border-border pt-4 font-mono text-xs text-muted-foreground">
          优先使用系统字体，未命中时由其他系统字体代替，最后才回退下载网页字体
        </footer>
      </article>
    </main>
  );
}
