import { Link, useLocation, useSearchParams } from 'react-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { Skeleton } from '@/components/ui/skeleton';
import { coverThumb } from '@/lib/cover-thumb';
import { RandomCoverImg, isRandomCover } from '@/components/random-cover';
import { getPostPageviews, readCachedPageviews } from '@/lib/pageviews';
import { fetchJsonCached } from '@/lib/content-cache';
import { LoadErrorPanel, useAutoReload } from '@/components/load-error';
import type { ListOriginState } from '@/components/back-to-list';

const DOMAIN = import.meta.env.VITE_POSTS_DOMAIN || 'https://blog-data.520pro.top';

interface PostEntry {
  slug: string;
  title: string;
  published: string;
  description: string;
  tags: string[];
  image?: string | null;
  pinned?: boolean;
  category?: string | null;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function highlight(text: string, query: string): string {
  const safe = escapeHtml(text);
  if (!query) return safe;
  return safe.replace(
    new RegExp(`(${escapeRegExp(escapeHtml(query))})`, 'gi'),
    '<mark class="rounded-sm bg-amber-200 dark:bg-amber-800 px-0.5">$1</mark>',
  );
}

const PER_PAGE = 30;

interface PagePayload {
  page: number;
  perPage: number;
  total: number;
  pageCount: number;
  posts: PostEntry[];
}

/** 从任意 posts.json 响应中取出文章数组（兼容旧「数组」与新「索引对象」） */
function extractPosts(json: unknown): PostEntry[] {
  if (Array.isArray(json)) return json as PostEntry[];
  const posts = (json as { posts?: PostEntry[] } | null)?.posts;
  return Array.isArray(posts) ? posts : [];
}

function PostViews({ slug }: { slug: string }) {
  const [views, setViews] = useState<number | null>(() => readCachedPageviews(slug));
  useEffect(() => {
    let cancelled = false;
    const cached = readCachedPageviews(slug);
    if (cached !== null) setViews(cached);
    getPostPageviews(slug).then((n) => {
      if (!cancelled && typeof n === 'number') setViews(n);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [slug]);
  return (
    <>
      <span aria-hidden>·</span>
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        <Icon icon="lucide:eye" className="size-3" />
        <span className="tabular-nums">
          {views === null ? '—' : views.toLocaleString()}
        </span>
        次浏览
      </span>
    </>
  );
}
function sortForDisplay(posts: PostEntry[]): PostEntry[] {
  return [...posts].sort((a, b) => {
    if (a.pinned && !b.pinned) return -1;
    if (!a.pinned && b.pinned) return 1;
    return new Date(b.published).getTime() - new Date(a.published).getTime();
  });
}

/** 分页控件的页码序列，窄化显示：1 … 4 5 [6] 7 8 … 20 */
function pageWindow(current: number, count: number): (number | '…')[] {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i);
  const out: (number | '…')[] = [0];
  const lo = Math.max(1, current - 1);
  const hi = Math.min(count - 2, current + 1);
  if (lo > 1) out.push('…');
  for (let i = lo; i <= hi; i++) out.push(i);
  if (hi < count - 2) out.push('…');
  out.push(count - 1);
  return out;
}

export function PostsSearch() {
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  // 从详情页返回时优先用点卡片时记下的现场；整页刷新或外部进入时读 URL
  const origin = (location.state as ListOriginState | null)?.listSearch || location.search;
  const originParams = new URLSearchParams(origin.replace(/^\?/, ''));
  const pageParam = Number(originParams.get('page') ?? 0);
  const initialPage = Number.isInteger(pageParam) && pageParam >= 0 ? pageParam : 0;
  const [query, setQuery] = useState(originParams.get('q') ?? '');
  const inputRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const reloadBlocked = useAutoReload(loadError, 'posts-list');

  // 分页态：按需缓存每一页；元信息来自 posts-0.json / posts.json 索引
  const [pageCache, setPageCache] = useState<Map<number, PostEntry[]>>(new Map());
  const [pageCount, setPageCount] = useState(1);
  const [pageCountReady, setPageCountReady] = useState(false);
  const [currentPage, setCurrentPage] = useState(initialPage);
  const [pageLoading, setPageLoading] = useState(false);

  // 搜索用的全量索引：首次搜索时懒加载（分页模式下 posts-0 只含 30 篇）
  const [allPosts, setAllPosts] = useState<PostEntry[] | null>(null);
  // 旧后端（无分页文件）回退：把整份 posts.json 当作全量列表客户端分页
  const legacyRef = useRef(false);

  const fetchPage = useCallback(async (n: number): Promise<PostEntry[]> => {
    const { data } = await fetchJsonCached<PagePayload>(`${DOMAIN}/posts-${n}.json`);
    setPageCount(data.pageCount);
    setPageCountReady(true);
    return data.posts;
  }, []);

  // 首屏：优先拉 posts-0.json（仅 30 篇）；不存在则回退到整份 posts.json
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    fetchPage(0)
      .then((posts) => {
        if (cancelled) return;
        setPageCache(new Map([[0, posts]]));
        setLoading(false);
      })
      .catch(() => {
        // 回退：老后端没有分页文件，一次性取全量并客户端分页
        fetchJsonCached<unknown>(`${DOMAIN}/posts.json`)
          .then(({ data: json }) => {
            if (cancelled) return;
            legacyRef.current = true;
            const all = sortForDisplay(extractPosts(json));
            setAllPosts(all);
            setPageCount(Math.max(1, Math.ceil(all.length / PER_PAGE)));
            setPageCountReady(true);
            const cache = new Map<number, PostEntry[]>();
            for (let i = 0; i * PER_PAGE < all.length; i++) {
              cache.set(i, all.slice(i * PER_PAGE, (i + 1) * PER_PAGE));
            }
            setPageCache(cache);
            setLoading(false);
          })
          .catch(() => {
            if (cancelled) return;
            setLoadError(true);
            setLoading(false);
          });
      });
    return () => { cancelled = true; };
  }, [fetchPage]);

  const syncPageUrl = useCallback(
    (n: number) => {
      const next = new URLSearchParams(searchParams);
      if (n > 0) next.set('page', String(n));
      else next.delete('page');
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const goToPage = useCallback(
    (n: number) => {
      if (n < 0 || n >= pageCount || n === currentPage) return;
      if (pageCache.has(n)) {
        setCurrentPage(n);
        syncPageUrl(n);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      setPageLoading(true);
      fetchPage(n)
        .then((posts) => {
          setPageCache((prev) => new Map(prev).set(n, posts));
          setCurrentPage(n);
          syncPageUrl(n);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        })
        .catch(() => {})
        .finally(() => setPageLoading(false));
    },
    [pageCount, currentPage, pageCache, fetchPage, syncPageUrl],
  );

  // 直接打开 /posts?page=2 或从详情页返回时，首屏只拉了第 0 页，
  // 这里补拉目标页，否则页码对了但列表是空的
  useEffect(() => {
    if (initialPage <= 0 || pageCache.has(initialPage)) return;
    let cancelled = false;
    fetchPage(initialPage)
      .then((posts) => {
        if (!cancelled) setPageCache((prev) => new Map(prev).set(initialPage, posts));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [initialPage, pageCache, fetchPage]);

  // 直接打开 /posts?page=9 这类越界页码时回到第一页，避免空白列表
  useEffect(() => {
    if (pageCountReady && pageCount > 0 && initialPage >= pageCount) {
      setCurrentPage(0);
      syncPageUrl(0);
    }
  }, [pageCount, pageCountReady, initialPage, syncPageUrl]);

  const isSearching = query.trim().length > 0;

  // 首次搜索时懒加载全量索引（分页模式）；旧后端已持有全量
  useEffect(() => {
    if (!isSearching || allPosts !== null || legacyRef.current) return;
    fetchJsonCached<unknown>(`${DOMAIN}/posts.json`)
      .then(({ data: json }) => setAllPosts(extractPosts(json)))
      .catch(() => setAllPosts([]));
  }, [isSearching, allPosts]);

  // Cmd+K / Ctrl+K
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const searchIndexReady = allPosts !== null;

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    if (!allPosts) return null; // 索引仍在加载

    const keywords = q.split(/\s+/).filter(Boolean);
    if (keywords.length === 0) return [];

    const scored = allPosts
      .map((post) => {
        const title = post.title.toLowerCase();
        const desc = post.description.toLowerCase();
        const tags = post.tags.join(' ').toLowerCase();

        let matches = 0;
        for (const kw of keywords) {
          const re = new RegExp(escapeRegExp(kw), 'g');
          const inTitle = (title.match(re) || []).length;
          const inDesc = (desc.match(re) || []).length;
          const inTags = (tags.match(re) || []).length;
          matches += inTitle * 5 + inDesc * 3 + inTags * 2;
        }

        return { ...post, score: matches };
      })
      .filter((p) => p.score > 0)
      .sort((a, b) => b.score - a.score);

    return scored;
  }, [query, allPosts]);

  const currentPosts = pageCache.get(currentPage) ?? [];

  function PostCard({
    post,
    showScore,
  }: {
    post: PostEntry & { score?: number };
    showScore?: boolean;
  }) {
    return (
      <Link
        to={`/posts/${post.slug}`}
        state={{
          listSearch: `?page=${currentPage}${query.trim() ? `&q=${encodeURIComponent(query.trim())}` : ''}`,
        }}
        draggable={false}
        className="group flex h-full flex-col overflow-hidden border border-border bg-background transition-[transform,background-color,border-color,box-shadow] duration-200 ease-out hover:-translate-y-0.5 hover:border-muted-foreground hover:bg-card hover:shadow-md"
      >
        {post.image && (
          <div className="h-28 w-full shrink-0 overflow-hidden bg-muted">
            {/* 与 app/routes/posts.tsx 的 PostCard 保持一致：走本站 /thumb 端点
                而不是原图，并补上 lazy / 尺寸 / 低优先级；随机封面标记则走 /api/random */}
            <RandomCoverImg
              src={isRandomCover(post.image) ? post.image : coverThumb(post.image, 480)}
              srcSet={`${coverThumb(post.image, 288)} 288w, ${coverThumb(post.image, 480)} 480w`}
              sizes="(min-width: 1280px) 256px, (min-width: 768px) 320px, 45vw"
              alt={post.title}
              width={480}
              height={288}
              className="size-full object-cover"
              loading="lazy"
              decoding="async"
              fetchPriority="low"
            />
          </div>
        )}

        <article className="flex min-w-0 flex-1 flex-col gap-2 p-3">
          {showScore && post.score != null && (
            <span className="text-xs tabular-nums text-muted-foreground/80">
              {post.score} 匹配
            </span>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground mb-2 leading-none">
              {post.pinned && (
                <>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400">
                    <Icon icon="lucide:pin" className="size-3" />
                    置顶
                  </span>
                  <span aria-hidden>·</span>
                </>
              )}
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <Icon icon="lucide:calendar" className="size-3" />
                <time dateTime={post.published}>
                  {post.published.slice(0, 10)}
                </time>
              </span>
              <PostViews slug={post.slug} />
              {post.category && (
                <>
                  <span aria-hidden>·</span>
                  <span className="text-xs text-muted-foreground">{post.category}</span>
                </>
              )}
            </div>

            {isSearching ? (
              <h2
                className="text-base font-medium group-hover:text-foreground transition-colors leading-snug"
                dangerouslySetInnerHTML={{ __html: highlight(post.title, query) }}
              />
            ) : (
              <h2 className="text-base font-medium group-hover:text-foreground transition-colors leading-snug line-clamp-2">
                {post.title}
              </h2>
            )}

            {post.description && (
              isSearching ? (
                <p
                  className="mt-1 text-sm text-muted-foreground line-clamp-2"
                  dangerouslySetInnerHTML={{ __html: highlight(post.description, query) }}
                />
              ) : (
                <p className="mt-1 text-sm text-muted-foreground line-clamp-2">{post.description}</p>
              )
            )}
          </div>

          {post.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {post.tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex w-fit items-center bg-foreground/10 px-2 py-0.5 text-xs font-medium text-foreground"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}
        </article>
      </Link>
    );
  }

  if (loading) {
    return (
      <>
        <div className="mb-6 flex flex-col gap-3">
          <h1 className="sr-only">博客</h1>
          <div className="flex w-full items-center gap-3">
            <Skeleton className="h-9 min-w-0 flex-1" />
            <Skeleton className="size-9 shrink-0" />
          </div>
        </div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="overflow-hidden border border-border">
              <Skeleton className="h-28 w-full" />
              <div className="space-y-2.5 p-3">
                <Skeleton className="h-3 w-3/5" />
                <Skeleton className="h-5 w-4/5" />
                <Skeleton className="h-3 w-full" />
              </div>
            </div>
          ))}
        </div>
      </>
    );
  }

  return (
    <>
      <header className="mb-6 flex flex-col gap-3">
        <h1 className="sr-only">博客</h1>

        {/* 搜索框与 RSS 并排同一行：输入框撑满剩余宽度，RSS 固定方块。
            高度用 h-9 而不是原站的 h-8 —— 本站根字号 93.5%，h-8 只有 29.9px，
            比原站 32px 矮一截；h-9 加回字号缩掉的那部分。 */}
        <div className="flex w-full items-center gap-3">
          <div className="relative min-w-0 flex-1">
            <Icon
              icon="lucide:search"
              className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-muted-foreground"
            />
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="搜索文章"
              placeholder="搜索标题、摘要、标签和正文…"
              className="h-9 w-full min-w-0 border border-transparent bg-foreground/10 ps-9 pe-10 text-sm transition-[color,box-shadow] duration-200 outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none"
            />
            {isSearching && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="清空搜索"
                className="absolute inset-y-0 end-3 my-auto flex size-4 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
              >
                <Icon icon="lucide:x" className="size-4" />
              </button>
            )}
          </div>

          <a
            href="/posts/rss.xml"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="订阅 RSS"
            title="订阅 RSS"
            className="inline-flex size-9 shrink-0 items-center justify-center border border-transparent bg-foreground/10 text-foreground transition-colors hover:bg-foreground/20"
          >
            <Icon icon="lucide:rss" className="size-4" />
          </a>
        </div>

        <p aria-live="polite" className="text-sm text-muted-foreground empty:hidden">
          {isSearching && searchIndexReady ? `找到 ${results?.length ?? 0} 篇文章` : ''}
        </p>
      </header>

      {/* Results */}
      {isSearching ? (
        !searchIndexReady ? (
          <p className="text-sm text-muted-foreground py-8 text-center">正在加载全部文章以供搜索…</p>
        ) : (
          <>
            {results && results.length === 0 ? (
              <p className="text-sm text-muted-foreground py-8 text-center">
                没有找到匹配的文章
              </p>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3">
                {results?.map((post) => (
                  <PostCard key={post.slug} post={post} showScore />
                ))}
              </div>
            )}
          </>
        )
      ) : loadError ? (
        <LoadErrorPanel
          title="文章列表没能加载"
          detail={
            reloadBlocked
              ? '已经自动刷新过一次还是没拿到，可能是数据源暂时故障'
              : '正在自动刷新，稍等一下就好'
          }
        />
      ) : currentPosts.length === 0 ? (
        <p className="text-muted-foreground">暂无文章</p>
      ) : (
        <>
          <div className={`grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3 transition-opacity ${pageLoading ? 'opacity-50' : ''}`}>
            {currentPosts.map((post) => (
              <PostCard key={post.slug} post={post} />
            ))}
          </div>

          {pageCount > 1 && (
            <nav className="mt-6 flex items-center justify-center gap-1.5 font-mono text-sm" aria-label="分页导航">
              <button
                onClick={() => goToPage(currentPage - 1)}
                disabled={currentPage === 0 || pageLoading}
                className="flex size-9 items-center justify-center border border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40 disabled:pointer-events-none transition-colors"
                aria-label="上一页"
              >
                <Icon icon="lucide:chevron-left" className="size-4" />
              </button>
              {pageWindow(currentPage, pageCount).map((p, i) =>
                p === '…' ? (
                  <span key={`gap-${i}`} className="px-1 text-muted-foreground">…</span>
                ) : (
                  <button
                    key={p}
                    onClick={() => goToPage(p)}
                    disabled={pageLoading}
                    aria-current={p === currentPage ? 'page' : undefined}
                    className={`flex size-9 items-center justify-center border transition-colors ${
                      p === currentPage
                        ? 'border-foreground bg-foreground text-background'
                        : 'border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground'
                    }`}
                  >
                    {p + 1}
                  </button>
                ),
              )}
              <button
                onClick={() => goToPage(currentPage + 1)}
                disabled={currentPage >= pageCount - 1 || pageLoading}
                className="flex size-9 items-center justify-center border border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40 disabled:pointer-events-none transition-colors"
                aria-label="下一页"
              >
                <Icon icon="lucide:chevron-right" className="size-4" />
              </button>
            </nav>
          )}
        </>
      )}
    </>
  );
}
