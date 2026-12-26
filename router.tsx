import { createBrowserRouter, Link, Navigate, Outlet, useLocation } from 'react-router';
import RootLayout from '@/layouts/root-layout';
import { redirects } from '@/lib/redirects';
import { RedirectPageClient } from '@/app/[...slug]/redirect-page-client';
import { RouteError } from '@/components/route-error';

// 首页保持同步加载：绝大多数首次访问落在 /，避免「入口 JS → 再拉页面 chunk」的二次往返
import HomePage from '@/app/page';

// 其余页面全部路由级懒加载（route.lazy），导航时才拉取对应 chunk；
// React Router 会在 chunk 加载完成前停留在当前页面，不产生空白/闪烁
const page = (load: () => Promise<{ default: React.ComponentType }>) =>
  async () => ({ Component: (await load()).default });

/**
 * 空状态页（404 / 建设中 / 论坛装修中）共用的返回入口。
 *
 * 原来是个裸文字链接，夹在居中的标题和说明之间毫无可点感——用户在这些「哪儿都
 * 去不了」的页面上唯一能做的事就是回首页，这个动作却长得像正文。套上 outline
 * 按钮（1px 边框 + hover 反色）让它一眼是按钮，跟站内其它按钮同一套语法。
 */
function BackHome() {
  return (
    <Link to="/" className="inline-flex items-center justify-center border border-border bg-transparent px-4 py-2 text-sm font-medium transition-colors duration-75 hover:border-foreground hover:bg-foreground hover:text-background">
      返回首页
    </Link>
  );
}

function NotFoundPage() {
  return (
    <main className="container mx-auto px-4 py-16 text-center">
      <h1 className="text-6xl font-bold mb-4">404</h1>
      <p className="text-muted-foreground mb-8">页面未找到</p>
      <BackHome />
    </main>
  );
}

function BuildingPage() {
  return (
    <main className="container mx-auto max-w-6xl px-4 py-24 text-center">
      <h1 className="text-3xl font-bold mb-3">建设中</h1>
      <p className="text-muted-foreground mb-8">该功能正在建设，敬请期待</p>
      <BackHome />
    </main>
  );
}

/**
 * 全站规范形态为「无尾斜杠」：/posts/x 而非 /posts/x/。
 * 边缘 Worker 已对带斜杠请求做 301，这里只兜底 SPA 内部导航（history API 不经边缘）。
 * 统一形态同时保证浏览量统计不会因两种写法被记成两条。
 */
function TrailingSlashRedirect() {
  // hash 必须一并保留：GitHub OAuth 回调通过 #token=... 回传凭证，丢掉会导致登录失败
  const { pathname, search, hash } = useLocation();
  if (pathname !== '/' && pathname.endsWith('/')) {
    return <Navigate to={pathname.replace(/\/+$/, '') + search + hash} replace />;
  }
  return <Outlet />;
}

const redirectRoutes = Object.entries(redirects).map(([path, dest]) => ({
  path: path.slice(1),
  element: <RedirectPageClient destination={dest} />,
}));

export const router = createBrowserRouter([
  {
    element: <TrailingSlashRedirect />,
    HydrateFallback: () => null,
    ErrorBoundary: RouteError,
    children: [
      {
        element: <RootLayout />,
        ErrorBoundary: RouteError,
        children: [
          { index: true, element: <HomePage /> },
          { path: 'posts', lazy: page(() => import('@/app/posts/page')) },
          { path: 'posts/:slug', lazy: page(() => import('@/app/posts/[slug]/page')) },
          { path: 'links', lazy: page(() => import('@/app/links/page')) },
          // 友链与赞助已合并到 /links，旧路径保留路由做客户端兜底跳转，
          // 边缘层 302 见 public/_redirects（两边必须同步）
          { path: 'friends', lazy: page(() => import('@/app/friends/page')) },
          { path: 'sponsors', lazy: page(() => import('@/app/sponsors/page')) },
          { path: 'files', element: <BuildingPage /> },
          { path: 'cover', lazy: page(() => import('@/app/cover/page')) },
          { path: 'watermark', lazy: page(() => import('@/app/watermark/page')) },
          { path: 'convert', lazy: page(() => import('@/app/convert/page')) },
          { path: 'bili-cover', lazy: page(() => import('@/app/bili-cover/page')) },
          { path: 'tier', lazy: page(() => import('@/app/tier/page')) },
          { path: 'privacy', lazy: page(() => import('@/app/privacy/page')) },
          { path: 'agree', lazy: page(() => import('@/app/agree/page')) },
          { path: 'stack', lazy: page(() => import('@/app/stack/page')) },
          { path: 'fonts', lazy: page(() => import('@/app/fonts/page')) },
          { path: 'tools', lazy: page(() => import('@/app/tools/page')) },
          { path: 'word-counter', lazy: page(() => import('@/app/word-counter/page')) },
          { path: 'image-cropper', lazy: page(() => import('@/app/image-cropper/page')) },
          { path: 'image-compressor', lazy: page(() => import('@/app/image-compressor/page')) },
          { path: 'image-grid-split', lazy: page(() => import('@/app/image-grid-split/page')) },
          { path: 'color-picker', lazy: page(() => import('@/app/color-picker/page')) },
          { path: 'qr-code', lazy: page(() => import('@/app/qr-code/page')) },
          { path: 'flash-card', lazy: page(() => import('@/app/flash-card/page')) },
          { path: 'gif-editor', lazy: page(() => import('@/app/gif-editor/page')) },
          { path: 'json-formatter', lazy: page(() => import('@/app/json-formatter/page')) },
          { path: 'password-generator', lazy: page(() => import('@/app/password-generator/page')) },
          { path: 'timestamp', lazy: page(() => import('@/app/timestamp/page')) },
          { path: 'announcements', lazy: page(() => import('@/app/announcements/page')) },
          { path: 'announcements/:slug', lazy: page(() => import('@/app/announcements/page')) },
          { path: 'building', element: <BuildingPage /> },
          ...redirectRoutes,
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
]);
