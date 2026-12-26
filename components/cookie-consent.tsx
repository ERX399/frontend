'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { COOKIE_PREFERENCES_LABEL } from '@/lib/constants';
import {
  loadFontPreference,
  saveFontPreference,
  type FontPreference,
} from '@/lib/fonts';

type CookieView = 'banner' | 'settings' | null;
type SettingsOrigin = 'banner' | 'page';

const FONT_OPTIONS: Array<{ value: FontPreference; label: string; desc: string }> = [
  {
    value: 'auto',
    label: '自动（推荐）',
    desc: '优先使用系统字体，检测不到可替代字体时才下载网页字体',
  },
  { value: 'system', label: '系统字体', desc: '只使用设备自带字体，不下载任何网页字体' },
  { value: 'webfont', label: '网页字体', desc: '始终使用本站提供的四套网页字体' },
];

interface ConsentPreferences {
  necessary: boolean;
  functional: boolean;
}

const STORAGE_KEY = 'cookie-consent-preferences';
const CONSENT_VERSION = '2.0';

function loadPreferences(): { prefs: ConsentPreferences; agreed: boolean } | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const data = JSON.parse(stored);
      if (data.version === CONSENT_VERSION && data.agreed) {
        return { prefs: data.preferences, agreed: true };
      }
    }
  } catch {}
  return null;
}

function savePreferencesToStorage(preferences: ConsentPreferences) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: CONSENT_VERSION,
        preferences,
        agreed: true,
        timestamp: Date.now(),
      }),
    );
  } catch {}
}

export function CookieConsent() {
  const [view, setView] = useState<CookieView | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [preferences, setPreferences] = useState<ConsentPreferences>({
    necessary: true,
    functional: false,
  });
  const [fontPreference, setFontPreference] = useState<FontPreference>('auto');
  const [settingsOrigin, setSettingsOrigin] = useState<SettingsOrigin>('page');
  const dialogRef = useRef<HTMLDivElement>(null);

  // 弹窗打开时把焦点移进弹窗，否则键盘 Tab 会落到遮罩背后的页面元素上
  useEffect(() => {
    if (!view) return;
    dialogRef.current?.focus();
  }, [view]);

  // Apply consent by dispatching event
  const applyConsent = useCallback((prefs: ConsentPreferences) => {
    window.dispatchEvent(
      new CustomEvent('cookie-consent-updated', { detail: prefs }),
    );
  }, []);

  const saveSettings = useCallback(
    (prefs: ConsentPreferences) => {
      savePreferencesToStorage(prefs);
      applyConsent(prefs);
    },
    [applyConsent],
  );

  const acceptAll = useCallback(() => {
    const prefs = { necessary: true, functional: true };
    setPreferences(prefs);
    saveSettings(prefs);
    setView(null);
  }, [saveSettings]);

  const acceptNecessary = useCallback(() => {
    const prefs = { necessary: true, functional: false };
    setPreferences(prefs);
    saveSettings(prefs);
    setView(null);
  }, [saveSettings]);

  const saveCustomSettings = useCallback(() => {
    const prefs = { ...preferences, necessary: true };
    setPreferences(prefs);
    saveSettings(prefs);
    setView(null);
  }, [preferences, saveSettings]);

  const withdrawConsent = useCallback(() => {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {}
    setAgreed(false);
    setView('banner');
  }, []);

  const openSettings = useCallback((origin: SettingsOrigin) => {
    setSettingsOrigin(origin);
    setView('settings');
  }, []);

  const closeSettings = useCallback(() => {
    setView(null);
  }, []);

  const goBackFromSettings = useCallback(() => {
    setView(settingsOrigin === 'banner' ? 'banner' : null);
  }, [settingsOrigin]);

  // 焦点循环：Tab 到最后一个可聚焦元素后回到第一个，Shift+Tab 反向同理
  const trapFocus = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    const root = event.currentTarget;
    const focusable = Array.from(
      root.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.offsetParent !== null);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === root)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }, []);

  // Handle open_preferences_center clicks
  useEffect(() => {
    const handleClick = (e: Event) => {
      const target = e.target as HTMLElement;
      if (
        target.id === 'open_preferences_center' ||
        target.closest('#open_preferences_center')
      ) {
        e.preventDefault();
        openSettings('page');
      }
    };

    document.addEventListener('click', handleClick);
    return () => document.removeEventListener('click', handleClick);
  }, [openSettings]);

  // Init：只读 localStorage。
  // 以前这里还会读写 ?cookie=banner|settings —— 首次访问必定 replaceState
  // 把参数写进地址栏，用户复制链接就带着它，白白污染每一个 URL。
  // 弹窗是模态的，本来也不需要可分享的深链；入口走 #open_preferences_center。
  useEffect(() => {
    const existing = loadPreferences();
    if (!existing) {
      setView('banner');
    } else {
      setPreferences(existing.prefs);
      setAgreed(true);
    }
    setFontPreference(loadFontPreference());
  }, []);

  const changeFontPreference = useCallback((next: FontPreference) => {
    setFontPreference(next);
    void saveFontPreference(next);
  }, []);

  return (
    <>
      {/* Banner */}
      {view === 'banner' && (
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="cookie-consent-title"
          tabIndex={-1}
          onKeyDown={trapFocus}
          className="fixed inset-0 z-50 bg-background/80 outline-none"
        >
          {/* 手机上横幅整块贴到屏幕底边：外层不留内边距，卡片自己去掉左右和
              底边的框（下边缘就是屏幕边缘，那条线没有意义）。md 起恢复成浮块。
              这里必须显式写 mx-0 —— Card 默认带 -mx-4 是为了抵消页面容器的
              px-4，而这个外层在手机上没有 px，照搬就会横向溢出 16px */}
          <div className="fixed bottom-0 left-0 right-0 p-0 md:p-6">
            <Card className="mx-0 max-w-3xl border-b-0 md:mx-auto md:border">
              <CardHeader className="pb-2">
                <CardTitle id="cookie-consent-title" className="flex items-center gap-2">
                  <Icon icon="lucide:cookie" className="h-5 w-5" />
                  隐私与协议
                </CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                <p className="text-xs text-muted-foreground mb-3">
                  继续使用本网站即表示你同意以下协议及隐私政策中所述的 Cookie
                  使用方式。
                </p>
                <div className="space-y-4">
                  <p className="text-sm text-muted-foreground">
                    点击&quot;接受全部&quot;即表示您同意我们使用所有
                    Cookie，您也可以点击&quot;自定义设置&quot;来选择您希望启用的
                    Cookie 类型。
                  </p>

                  <div className="flex items-center gap-3">
                    <Checkbox
                      checked={agreed}
                      onCheckedChange={(c) => setAgreed(!!c)}
                      id="agree-checkbox"
                    />
                    <Label htmlFor="agree-checkbox">
                      我已阅读并同意
                      <a
                        href="/agree"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline text-primary hover:no-underline inline mx-1"
                      >
                        《用户协议》
                      </a>
                      和
                      <a
                        href="/privacy"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline text-primary hover:no-underline inline ml-1"
                      >
                        《隐私政策》
                      </a>
                    </Label>
                  </div>

                  <div className="flex flex-wrap gap-3">
                    <Button onClick={acceptAll} disabled={!agreed}>
                      <Icon icon="lucide:check-check" className="mr-2 h-4 w-4" />
                      接受全部
                    </Button>
                    <Button
                      variant="outline"
                      onClick={acceptNecessary}
                      disabled={!agreed}
                    >
                      仅必要 Cookie
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => openSettings('banner')}
                      disabled={!agreed}
                    >
                      <Icon icon="lucide:settings" className="mr-2 h-4 w-4" />
                      自定义设置
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* Settings Dialog */}
      {view === 'settings' && (
        <div className="fixed inset-0 z-50 bg-background overflow-y-auto">
          <div className="max-w-2xl mx-auto px-6 py-8">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-lg font-bold">{COOKIE_PREFERENCES_LABEL}</h2>
              <button
                type="button"
                className="text-muted-foreground hover:text-background p-2 rounded-md hover:bg-foreground"
                onClick={closeSettings}
              >
                <Icon icon="lucide:x" className="size-7" />
              </button>
            </div>
            <p className="text-sm text-muted-foreground mb-6">
              请阅读并同意用户协议与隐私政策，并选择您希望启用的 Cookie
              类型。必要 Cookie 无法禁用。
            </p>

            <div className="space-y-6 py-4">
              <div className="flex items-center gap-3">
                <Checkbox
                  checked={agreed}
                  onCheckedChange={(c) => setAgreed(!!c)}
                  id="agree-checkbox-dialog"
                />
                <Label htmlFor="agree-checkbox-dialog">
                  我已阅读并同意
                  <a
                    href="/agree"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline text-primary hover:no-underline inline mx-1"
                  >
                    《用户协议》
                  </a>
                  和
                  <a
                    href="/privacy"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline text-primary hover:no-underline inline ml-1"
                  >
                    《隐私政策》
                  </a>
                </Label>
              </div>

              {/* Necessary */}
              <div className="space-y-3">
                <div className="flex items-start gap-3">
                  <Checkbox checked={true} disabled={true} className="mt-1" />
                  <div className="flex-1">
                    <h3 className="font-semibold">必要 Cookie</h3>
                    <p className="text-sm text-muted-foreground mt-1 mb-2">
                      这些 Cookie 对于网站的基本功能是必需的，无法禁用。
                    </p>
                    <ul className="text-sm text-muted-foreground space-y-1 list-disc list-inside">
                      <li>Umami Analytics - 网站统计</li>
                    </ul>
                  </div>
                </div>
              </div>

              {/* Functional */}
              <div className="space-y-3">
                <div className="flex items-start gap-3">
                  <Checkbox
                    checked={preferences.functional}
                    onCheckedChange={(c) =>
                      setPreferences((p) => ({ ...p, functional: !!c }))
                    }
                    className="mt-1"
                  />
                  <div className="flex-1">
                    <h3 className="font-semibold">功能性 Cookie</h3>
                    <p className="text-sm text-muted-foreground mt-1 mb-2">
                      这些 Cookie 用于增强网站功能和个性化体验。
                    </p>
                    <ul className="text-sm text-muted-foreground space-y-1 list-disc list-inside">
                      <li>Giscus - 评论系统</li>
                    </ul>
                  </div>
                </div>
              </div>

              {/* Font */}
              <div className="space-y-3">
                <div>
                  <h3 className="font-semibold">字体</h3>
                  <p className="text-sm text-muted-foreground mt-1">
                    默认优先使用你设备上的系统字体，只有检测不到可替代字体时才额外下载网页字体。
                  </p>
                </div>
                <div role="radiogroup" aria-label="字体偏好" className="grid gap-2">
                  {FONT_OPTIONS.map((option) => (
                    <label
                      key={option.value}
                      className="flex cursor-pointer items-start gap-3 border border-border p-3 transition-colors hover:bg-accent/40 has-[:checked]:border-primary"
                    >
                      <input
                        type="radio"
                        name="font-preference"
                        value={option.value}
                        checked={fontPreference === option.value}
                        onChange={() => changeFontPreference(option.value)}
                        className="mt-1 size-4 shrink-0 accent-primary"
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{option.label}</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          {option.desc}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>

            </div>

            <div className="mt-8 flex flex-col gap-2 items-center">
              <Button
                variant="destructive"
                className="w-full max-w-xs"
                onClick={withdrawConsent}
              >
                <Icon icon="lucide:circle-x" className="size-4 mr-1" />
                撤回同意
              </Button>
              <Button
                className="w-full max-w-xs"
                onClick={saveCustomSettings}
                disabled={!agreed}
              >
                保存设置
              </Button>
              <Button variant="outline" className="w-full max-w-xs" onClick={goBackFromSettings}>
                返回
              </Button>
            </div>
          </div>
        </div>
      )}

    </>
  );
}
