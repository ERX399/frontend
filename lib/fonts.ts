export type FontRole = 'sans' | 'mono' | 'heading' | 'display';
export type FontPreference = 'auto' | 'system' | 'webfont';

export const FONT_PREFERENCE_KEY = 'font-preference';
export const DEFAULT_FONT_PREFERENCE: FontPreference = 'auto';

const FONT_ROLES: FontRole[] = ['sans', 'mono', 'heading', 'display'];

const SYSTEM_CANDIDATES: Record<FontRole, string[]> = {
  sans: [
    'PingFang SC',
    'Hiragino Sans GB',
    'Microsoft YaHei',
    'Microsoft YaHei UI',
    'Noto Sans CJK SC',
    'Noto Sans SC',
    'Source Han Sans SC',
    'HarmonyOS Sans SC',
    'WenQuanYi Micro Hei',
    'Droid Sans Fallback',
    'Segoe UI',
    'Helvetica Neue',
    'Roboto',
    'DejaVu Sans',
    'Liberation Sans',
    'FreeSans',
    'Arial',
  ],
  display: [
    'PingFang SC',
    'Hiragino Sans GB',
    'Microsoft YaHei',
    'Microsoft YaHei UI',
    'Noto Sans CJK SC',
    'Noto Sans SC',
    'Source Han Sans SC',
    'HarmonyOS Sans SC',
    'WenQuanYi Micro Hei',
    'Droid Sans Fallback',
    'Segoe UI',
    'Helvetica Neue',
    'Roboto',
    'DejaVu Sans',
    'Liberation Sans',
    'FreeSans',
    'Arial',
  ],
  mono: [
    'SFMono-Regular',
    'SF Mono',
    'Menlo',
    'Monaco',
    'Consolas',
    'Cascadia Mono',
    'Liberation Mono',
    'DejaVu Sans Mono',
    'Noto Sans Mono',
    'Courier New',
  ],
  heading: [
    'Songti SC',
    'STSong',
    'SimSun',
    'NSimSun',
    'Noto Serif CJK SC',
    'Source Han Serif SC',
    'Georgia',
    'Times New Roman',
    'Liberation Serif',
    'DejaVu Serif',
    'FreeSerif',
  ],
};

const FONT_LOADERS: Record<FontRole, () => Promise<unknown>> = {
  sans: () => import('@fontsource-variable/inter/index.css'),
  mono: () => import('@fontsource-variable/geist-mono/index.css'),
  heading: () => import('@fontsource-variable/lora/index.css'),
  display: () => import('@fontsource-variable/geist/index.css'),
};

const loadedRoles = new Set<FontRole>();
const availabilityCache = new Map<FontRole, boolean>();
let applyToken = 0;

function setRoleAttribute(role: FontRole, enabled: boolean) {
  const root = document.documentElement;
  const attr = `font${role[0].toUpperCase()}${role.slice(1)}` as
    | 'fontSans'
    | 'fontMono'
    | 'fontHeading'
    | 'fontDisplay';
  if (enabled) root.dataset[attr] = 'web';
  else delete root.dataset[attr];
}

function isFontFamilyAvailable(family: string): boolean {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return true;
  const probe = 'mmmmmmmmmmlliWwQq0123';
  for (const base of ['monospace', 'serif', 'sans-serif']) {
    ctx.font = `72px ${base}`;
    const baseWidth = ctx.measureText(probe).width;
    ctx.font = `72px "${family}", ${base}`;
    if (ctx.measureText(probe).width !== baseWidth) return true;
  }
  return false;
}

export function hasSystemSubstitute(role: FontRole): boolean {
  if (typeof document === 'undefined') return true;
  const cached = availabilityCache.get(role);
  if (cached !== undefined) return cached;
  const available = SYSTEM_CANDIDATES[role].some(isFontFamilyAvailable);
  availabilityCache.set(role, available);
  return available;
}

export function loadFontPreference(): FontPreference {
  if (typeof localStorage === 'undefined') return DEFAULT_FONT_PREFERENCE;
  try {
    const raw = localStorage.getItem(FONT_PREFERENCE_KEY);
    if (raw === 'auto' || raw === 'system' || raw === 'webfont') return raw;
  } catch {}
  return DEFAULT_FONT_PREFERENCE;
}

export async function applyFontPreference(
  preference: FontPreference = loadFontPreference(),
): Promise<void> {
  if (typeof document === 'undefined') return;
  const token = ++applyToken;

  if (preference === 'system') {
    for (const role of FONT_ROLES) setRoleAttribute(role, false);
    return;
  }

  const needed =
    preference === 'webfont'
      ? FONT_ROLES
      : FONT_ROLES.filter((role) => !hasSystemSubstitute(role));

  for (const role of FONT_ROLES) {
    if (!needed.includes(role)) setRoleAttribute(role, false);
  }

  await Promise.all(
    needed.map(async (role) => {
      if (!loadedRoles.has(role)) {
        await FONT_LOADERS[role]();
        loadedRoles.add(role);
      }
      if (token !== applyToken) return;
      setRoleAttribute(role, true);
    }),
  );
}

export function saveFontPreference(preference: FontPreference): Promise<void> {
  try {
    localStorage.setItem(FONT_PREFERENCE_KEY, preference);
  } catch {}
  return applyFontPreference(preference);
}
