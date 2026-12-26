export type FontRole = 'sans' | 'mono' | 'heading' | 'display';

export const FONT_ROLES: FontRole[] = ['sans', 'mono', 'heading', 'display'];

export const SYSTEM_FONT_CANDIDATES: Record<FontRole, readonly string[]> = {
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

export const WEB_FONT_ROLES: FontRole[] = ['sans', 'heading'];

const FONT_LOADERS: Partial<Record<FontRole, () => Promise<unknown>>> = {
  sans: () => import('@fontsource-variable/inter/index.css'),
  heading: () => import('@fontsource-variable/lora/index.css'),
};

const loadedRoles = new Set<FontRole>();
const availabilityCache = new Map<string, boolean>();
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

export function isFontFamilyAvailable(family: string): boolean {
  if (typeof document === 'undefined') return false;
  const cached = availabilityCache.get(family);
  if (cached !== undefined) return cached;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return true;
  const probe = 'mmmmmmmmmmlliWwQq0123';
  let available = false;
  for (const base of ['monospace', 'serif', 'sans-serif']) {
    ctx.font = `72px ${base}`;
    const baseWidth = ctx.measureText(probe).width;
    ctx.font = `72px "${family}", ${base}`;
    if (ctx.measureText(probe).width !== baseWidth) {
      available = true;
      break;
    }
  }
  availabilityCache.set(family, available);
  return available;
}

export function getAvailableSystemFonts(role: FontRole): string[] {
  return SYSTEM_FONT_CANDIDATES[role].filter(isFontFamilyAvailable);
}

export async function loadWebFontRole(role: FontRole): Promise<void> {
  if (loadedRoles.has(role)) return;
  const loader = FONT_LOADERS[role];
  if (!loader) return;
  await loader();
  loadedRoles.add(role);
}

export async function ensureAllWebFonts(): Promise<void> {
  await Promise.all(WEB_FONT_ROLES.map((role) => loadWebFontRole(role)));
}

export async function applySystemFirstFonts(): Promise<void> {
  if (typeof document === 'undefined') return;
  const token = ++applyToken;
  const missing = WEB_FONT_ROLES.filter((role) => getAvailableSystemFonts(role).length === 0);

  for (const role of FONT_ROLES) {
    setRoleAttribute(role, false);
  }

  await Promise.all(
    missing.map(async (role) => {
      await loadWebFontRole(role);
      if (token !== applyToken) return;
      setRoleAttribute(role, true);
    }),
  );
}
