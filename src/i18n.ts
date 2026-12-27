import { getState } from './store';
import { ZH } from './zh';
import type { GoodsType } from './types';

export type Lang = 'en' | 'zh';
export const lang = (): Lang => getState().settings.lang ?? (navigator.language.startsWith('zh') ? 'zh' : 'en');

/** The label in the chosen language. Keys are the English text; {name} is filled from vars. */
export function t(en: string, vars?: Record<string, string | number>): string {
  // English never carries a Chinese or Japanese name in brackets
  let s = lang() === 'zh' ? (ZH[en] ?? en) : en.replace(/\s*\([^)]*[\u3040-\u30ff\u4e00-\u9fff][^)]*\)/g, '');
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/** Built-in types and groups shown in the chosen language; my own types as I named them. */
const TYPE_ZH: Record<string, string> = {
  'PVC figure': '手办', 'Plush (fluffy)': '毛绒', 'Plastic figure': '塑料公仔', 'Blind box figure': '盲盒',
  'Badge (吧唧)': '吧唧', 'Acrylic stand (立牌)': '立牌', Keychain: '挂件', Card: '卡', 'Shikishi (色纸)': '色纸',
  Sticker: '贴纸', 'Clear file': '文件夹', Gachapon: '扭蛋', Other: '其他',
  Figure: '公仔', 'Small goods': '小谷',
};
export function typeLabel(x: Pick<GoodsType, 'name'> & { custom?: boolean } | string): string {
  const name = typeof x === 'string' ? x : x.name;
  if (typeof x !== 'string' && x.custom) return name;
  if (lang() === 'zh') return TYPE_ZH[name] ?? name;
  return name.replace(/\s*\([^)]*[\u4e00-\u9fff][^)]*\)\s*$/, '');
}
export const groupLabel = (g: string) => (lang() === 'zh' ? TYPE_ZH[g] ?? g : g);
