// Themes, colours, fonts and branding (app name, logo, favicon).
import { esc } from './files.js';

export const COLOR_KEYS = [
  ['bg', '--bg', 'Main background'],
  ['sidebar', '--bg-2', 'Sidebar / menu background'],
  ['sidebarText', '--sb-text', 'Sidebar / menu text'],
  ['surface', '--surface', 'Cards, panels & dialogs'],
  ['surface2', '--surface-2', 'Composer, inputs & dropdowns'],
  ['text', '--text', 'Text'],
  ['accent', '--accent', 'Highlights (accent)'],
  ['userBubble', '--user-bubble', 'Your message bubble'],
  ['border', '--border', 'Borders'],
];

export const THEMES = {
  sage: { name: 'Sage', colors: { bg: '#eef2ec', sidebar: '#dfe8dc', sidebarText: '#2f3d33', surface: '#f7f9f5', surface2: '#ffffff', text: '#1c2620', accent: '#4f7a5f', userBubble: '#dbe6d6', border: '#cfdacb' } },
  sagedark: { name: 'Sage night', colors: { bg: '#161c18', sidebar: '#10150f', sidebarText: '#cfdccf', surface: '#1d241f', surface2: '#232b25', text: '#e6ede6', accent: '#7fb08f', userBubble: '#2a3a2f', border: '#344037' } },
  classic: { name: 'Grey & red', colors: { bg: '#ececec', sidebar: '#e3e3e3', sidebarText: '#3d3d3d', surface: '#f7f7f7', surface2: '#ffffff', text: '#1d1d1d', accent: '#c62828', userBubble: '#dcdcdc', border: '#d4d4d4' } },
  hal: { name: 'HAL 9000', colors: { bg: '#121212', sidebar: '#0a0a0a', sidebarText: '#c9c9c9', surface: '#1a1a1a', surface2: '#202020', text: '#ececec', accent: '#ff2a1a', userBubble: '#3a1512', border: '#353535' } },
  dark: { name: 'Dark', colors: { bg: '#1f1f1f', sidebar: '#171717', sidebarText: '#d0d0d0', surface: '#262626', surface2: '#2e2e2e', text: '#ececec', accent: '#e04848', userBubble: '#3a3a3a', border: '#3d3d3d' } },
  redmenu: { name: 'Red sidebar', colors: { bg: '#efefef', sidebar: '#9e1b1b', sidebarText: '#ffffff', surface: '#f8f8f8', surface2: '#ffffff', text: '#1d1d1d', accent: '#c62828', userBubble: '#e2dede', border: '#d6d6d6' } },
  paper: { name: 'Warm paper', colors: { bg: '#f4f1ea', sidebar: '#ebe6dc', sidebarText: '#4d473d', surface: '#faf8f3', surface2: '#ffffff', text: '#2b2620', accent: '#c2410c', userBubble: '#e6e0d3', border: '#ddd5c6' } },
  ocean: { name: 'Ocean blue', colors: { bg: '#eef2f6', sidebar: '#1e3a5f', sidebarText: '#e6eef8', surface: '#f8fafc', surface2: '#ffffff', text: '#1e293b', accent: '#2563eb', userBubble: '#dbe4f0', border: '#cfd8e3' } },
  forest: { name: 'Forest', colors: { bg: '#eef2ee', sidebar: '#e1e8e1', sidebarText: '#3e4b3e', surface: '#f7faf7', surface2: '#ffffff', text: '#1f2a1f', accent: '#2f7d46', userBubble: '#d8e4d8', border: '#cdd9cd' } },
  contrast: { name: 'High contrast', colors: { bg: '#ffffff', sidebar: '#000000', sidebarText: '#ffffff', surface: '#ffffff', surface2: '#ffffff', text: '#000000', accent: '#b00000', userBubble: '#e8e8e8', border: '#555555' } },
};

export const FONTS = {
  sans: ['Sans-serif (default)', 'var(--sans)'],
  serif: ['Serif (book style)', 'var(--serif)'],
  rounded: ['Rounded', '"SF Pro Rounded", Nunito, "Varela Round", ui-rounded, system-ui, sans-serif'],
  humanist: ['Humanist', 'Optima, Candara, "Segoe UI", "Noto Sans", sans-serif'],
  mono: ['Monospace', 'var(--mono)'],
};

export const APPEARANCE_DEFAULTS = {
  theme: 'classic', colors: {}, uiFont: 'sans', chatFont: 'serif', headingFont: 'serif', chatSize: 16.5, chatWidth: 760,
  appName: 'Ollama Studio', assistantName: '', showAvatar: true, greetingText: '',
};

const LOGO_KEY = 'fs.logo';
export const getLogo = () => { try { return localStorage.getItem(LOGO_KEY) || 'img/logo.png'; } catch { return 'img/logo.png'; } };
export const hasCustomLogo = () => getLogo() !== 'img/logo.png';
export function resetLogo() { localStorage.removeItem(LOGO_KEY); }
/** Resize an uploaded image to a 256px square PNG and store it. */
export async function setLogoFromFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const s = Math.min(img.width, img.height); // centre-crop to a square
    c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 256, 256);
    const data = c.toDataURL('image/png');
    localStorage.setItem(LOGO_KEY, data);
    return data;
  } finally { URL.revokeObjectURL(url); }
}

export function themeColors(settings) {
  return { ...THEMES.sage.colors, ...(THEMES[settings.theme]?.colors || {}), ...(settings.colors || {}) };
}
function luminance(hex) {
  const m = hex.replace('#', '').match(/.{2}/g); if (!m) return 1;
  const [r, g, b] = m.map(x => { const c = parseInt(x, 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function applyAppearance(settings) {
  const root = document.documentElement.style;
  const c = themeColors(settings);
  for (const [k, v] of COLOR_KEYS) root.setProperty(v, c[k]);
  root.setProperty('--on-accent', luminance(c.accent) > 0.5 ? '#111111' : '#ffffff');
  const dark = luminance(c.surface2) < 0.3;
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  const hl = document.querySelector('link[href*="highlight-github"]');
  if (hl) hl.href = dark ? 'vendor/highlight-github-dark.min.css' : 'vendor/highlight-github.min.css';
  root.setProperty('--ui-font', (FONTS[settings.uiFont] || FONTS.sans)[1]);
  root.setProperty('--chat-font', (FONTS[settings.chatFont] || FONTS.serif)[1]);
  root.setProperty('--heading-font', (FONTS[settings.headingFont] || FONTS.serif)[1]);
  root.setProperty('--chat-size', (+settings.chatSize || 16.5) + 'px');
  root.setProperty('--chat-w', (+settings.chatWidth || 760) + 'px');
  document.title = settings.appName || 'Ollama Studio';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', c.accent);
  let fav = document.querySelector('link[rel=icon]');
  if (!fav) { fav = document.createElement('link'); fav.rel = 'icon'; document.head.appendChild(fav); }
  const logo = getLogo();
  fav.href = hasCustomLogo() ? logo : 'img/favicon.png';
  const apple = document.querySelector('link[rel=apple-touch-icon]'); if (apple) apple.href = logo;
}

/** HTML for Settings → Appearance. */
export function appearanceHTML(settings, icon) {
  const c = themeColors(settings);
  const custom = Object.keys(settings.colors || {}).length > 0;
  const opt = (v, cur, label) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(label)}</option>`;
  const fontSel = (name, cur) => `<select name="${name}">${Object.entries(FONTS).map(([k, [l]]) => opt(k, cur, l)).join('')}</select>`;
  return `
  <div class="field"><label>Theme ${custom ? '<span class="badge red">customised</span>' : ''}</label>
    <div class="theme-grid">${Object.entries(THEMES).map(([k, t]) => `<button class="theme-opt ${settings.theme === k && !custom ? 'sel' : ''}" data-theme="${k}">
      <div class="sw"><i style="background:${t.colors.sidebar}"></i><i style="background:${t.colors.bg};flex:2"></i><i style="background:${t.colors.accent};flex:.6"></i></div>${esc(t.name)}</button>`).join('')}</div></div>
  <div class="field"><label>Colours</label>
    <div class="color-grid">${COLOR_KEYS.map(([k, , label]) => `<label class="color-field"><input type="color" data-color="${k}" value="${c[k]}">${esc(label)}</label>`).join('')}</div>
    ${custom ? `<button class="btn sm" data-reset-colors>${icon('refresh', 14)}Reset colours to theme</button>` : ''}</div>
  <div class="field-row">
    <div class="field"><label>Interface font</label>${fontSel('uiFont', settings.uiFont)}</div>
    <div class="field"><label>Response font</label>${fontSel('chatFont', settings.chatFont)}</div>
    <div class="field"><label>Headings font</label>${fontSel('headingFont', settings.headingFont)}</div>
    <div class="field"><label>Response text size: <b data-out="chatSize">${settings.chatSize}</b>px</label><input type="range" name="chatSize" min="13" max="22" step="0.5" value="${settings.chatSize}"></div>
    <div class="field"><label>Chat width</label><select name="chatWidth">${[[640, 'Narrow'], [760, 'Normal'], [920, 'Wide'], [1200, 'Extra wide']].map(([v, l]) => opt(v, settings.chatWidth, l)).join('')}</select></div>
  </div>
  <div class="section-title" style="font-size:16px;margin-top:8px">Branding</div>
  <div class="logo-row"><div class="logo-prev"><img src="${getLogo()}" alt=""></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" data-logo-up>${icon('upload', 14)}Upload logo / icon</button>${hasCustomLogo() ? `<button class="btn sm" data-logo-reset>Reset to default</button>` : ''}
    <div class="help" style="width:100%">PNG, JPG, SVG or WebP. Used in the sidebar, greeting, replies and as the browser tab icon.</div></div></div>
  <div class="field-row">
    <div class="field"><label>App name</label><input type="text" name="appName" value="${esc(settings.appName)}" placeholder="Ollama Studio"></div>
    <div class="field"><label>Assistant display name</label><input type="text" name="assistantName" value="${esc(settings.assistantName)}" placeholder="Model name (default)"></div>
  </div>
  <div class="field"><label>Custom greeting</label><input type="text" name="greetingText" value="${esc(settings.greetingText)}" placeholder="Good morning / afternoon / evening (automatic)"><div class="help">Use {name} to insert your name.</div></div>
  <label class="check"><input type="checkbox" name="showAvatar" ${settings.showAvatar ? 'checked' : ''}>Show logo next to assistant replies</label>`;
}
