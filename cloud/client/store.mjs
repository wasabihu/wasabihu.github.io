/** 允许保存和展示的网址协议白名单（放行本地文件与常用桌面协议，拒绝脚本/数据协议）。 */
export const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'file:', 'chrome:', 'edge:', 'obsidian:', 'vscode:']);
/** 浏览器会拦截从 https:// 页面直接跳转的本机协议，点击时自动复制地址。 */
export const COPY_ONLY_PROTOCOLS = new Set(['file:', 'chrome:', 'edge:']);
export function isAllowedBookmarkProtocol(protocol) {
  return ALLOWED_PROTOCOLS.has(protocol);
}
export function isCopyOnlyProtocol(protocol) {
  return COPY_ONLY_PROTOCOLS.has(protocol);
}
/** 默认标签页顺序与名称（未自定义时回退到此表）。 */
export const DEFAULT_TABS = [
  ['fragment-1', '常用'],
  ['fragment-2', '工具'],
  ['fragment-3', '其他'],
  ['fragment-4', '收藏'],
  ['fragment-6', '其他 2']
];
/** 解析当前文档的标签页列表，自动回退默认名称。 */
export function resolveTabs(current) {
  const custom = current?.tabLabels && typeof current.tabLabels === 'object' ? current.tabLabels : {};
  return DEFAULT_TABS.map(([id, fallback]) => {
    const candidate = typeof custom[id] === 'string' ? custom[id].trim() : '';
    return [id, candidate ? candidate.slice(0, 24) : fallback];
  });
}
/** 生成更新标签页名称后的独立草稿；全部恢复默认时省略 tabLabels 字段。 */
export function editTabLabels(current, nextLabels) {
  const data = structuredClone(current);
  const tabLabels = {};
  for (const [id, fallback] of DEFAULT_TABS) {
    const raw = typeof nextLabels?.[id] === 'string' ? nextLabels[id].trim() : '';
    const value = (raw || fallback).slice(0, 24);
    if (value !== fallback) tabLabels[id] = value;
  }
  if (Object.keys(tabLabels).length) data.tabLabels = tabLabels;
  else delete data.tabLabels;
  return data;
}
const VALID_PAGES = new Set(DEFAULT_TABS.map(([id]) => id));
const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
function assertClientText(value, max, required = true) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw new Error('请检查名称、网址和备注的长度。');
  }
  return value.trim();
}
function assertClientId(value) {
  const result = assertClientText(value, 100);
  if (!/^[\w-]+$/.test(result) || FORBIDDEN_KEYS.has(result)) throw new Error('收藏编号无效。');
  return result;
}
function assertClientSeq(value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0 || n > 1000000) throw new Error('排序应为 0 到 1000000 的整数。');
  return n;
}
/** 在前端乐观提交前执行与服务端一致的校验，避免非法输入在弹窗关闭后才失败。 */
export function validateDraft(input) {
  if (!input || !Array.isArray(input.categories) || !input.links || Array.isArray(input.links) || typeof input.links !== 'object' || input.categories.length > 200) {
    throw new Error('收藏数据格式无效。');
  }
  const categoryIds = new Set();
  const linkIds = new Set();
  const categories = input.categories.map(c => {
    if (!c || !VALID_PAGES.has(c.page)) throw new Error('请选择有效的标签页。');
    const categoryId = assertClientId(c.id);
    if (categoryIds.has(categoryId)) throw new Error('分类编号重复。');
    categoryIds.add(categoryId);
    return { id: categoryId, name: assertClientText(c.name, 120), seq: assertClientSeq(c.seq), page: c.page };
  });
  const links = {};
  for (const key of Object.keys(input.links)) {
    if (!categoryIds.has(key)) throw new Error('链接所属分类不存在。');
  }
  for (const category of categories) {
    const group = input.links[category.id];
    if (!Array.isArray(group)) throw new Error('分类链接格式无效。');
    links[category.id] = group.map(link => {
      if (!link) throw new Error('链接格式无效。');
      const linkId = assertClientId(link.id);
      if (linkIds.has(linkId)) throw new Error('链接编号重复。');
      linkIds.add(linkId);
      const href = assertClientText(link.href, 2048);
      let url;
      try { url = new URL(href); } catch { throw new Error('请输入完整的网址，例如 https://example.com 或 file:///...。'); }
      if (!isAllowedBookmarkProtocol(url.protocol) || url.username || url.password) {
        throw new Error('网址仅支持 HTTP、HTTPS、file:// 及常用本地协议，且不能包含账号密码。');
      }
      return { id: linkId, text: assertClientText(link.text, 200), href, title: assertClientText(link.title || '', 2000, false), seq: String(assertClientSeq(link.seq)) };
    });
  }
  const output = { categories, links };
  if (input.tabLabels !== undefined) {
    if (!input.tabLabels || Array.isArray(input.tabLabels) || typeof input.tabLabels !== 'object') throw new Error('标签页名称格式无效。');
    const tabLabels = {};
    for (const key of Object.keys(input.tabLabels)) {
      if (FORBIDDEN_KEYS.has(key) || !VALID_PAGES.has(key)) throw new Error('包含无效的标签页编号。');
      tabLabels[key] = assertClientText(input.tabLabels[key], 24);
    }
    if (Object.keys(tabLabels).length) output.tabLabels = tabLabels;
  }
  if (linkIds.size > 5000 || new TextEncoder().encode(JSON.stringify(output)).length > 450000) {
    throw new Error('收藏数据过大，请先导出并整理。');
  }
  return output;
}
/** 撤销刚删除的网址或分类（精准合回当前文档，不覆盖期间的其他操作）。 */
export function restoreDeletedRecord(current, deleted) {
  const data = structuredClone(current);
  if (!deleted) return data;
  if (deleted.kind === 'link') {
    const categoryId = deleted.categoryId;
    if (!data.categories.some(c => c.id === categoryId)) {
      if (deleted.category) {
        data.categories.push(structuredClone(deleted.category));
        data.links[categoryId] = [];
      } else {
        throw new Error('原所属分类已不存在，无法撤销。');
      }
    }
    for (const id of Object.keys(data.links)) {
      data.links[id] = (data.links[id] || []).filter(item => item.id !== deleted.link.id);
    }
    data.links[categoryId] = [...(data.links[categoryId] || []), structuredClone(deleted.link)];
    return data;
  }
  if (deleted.kind === 'category') {
    const category = structuredClone(deleted.category);
    if (!data.categories.some(c => c.id === category.id)) {
      data.categories.push(category);
    }
    const restoredLinks = structuredClone(deleted.links || []);
    const restoredIds = new Set(restoredLinks.map(item => item.id));
    for (const id of Object.keys(data.links)) {
      if (id !== category.id) {
        data.links[id] = (data.links[id] || []).filter(item => !restoredIds.has(item.id));
      }
    }
    const existing = (data.links[category.id] || []).filter(item => !restoredIds.has(item.id));
    data.links[category.id] = [...existing, ...restoredLinks];
    return data;
  }
  return data;
}
/** 云端保存状态；支持同步阻塞保存与 0ms 乐观更新 + 后台串行合并同步。 */
export class CloudStore {
  constructor(transport = (...args) => fetch(...args)) {
    this.transport = transport;
    this.document = null;
    this.confirmedDocument = null;
    this.saving = false;
    this.syncState = 'idle';
    this.syncError = null;
    this.pendingOps = 0;
    this._syncGen = 0;
    this._syncedGen = 0;
    this._listeners = new Set();
    this._drainPromise = null;
  }
  get hasPending() { return this._syncGen > this._syncedGen; }
  subscribe(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }
  _emit() {
    const snapshot = {
      syncState: this.syncState,
      syncError: this.syncError,
      pendingOps: this.pendingOps,
      saving: this.saving,
      hasPending: this.hasPending
    };
    for (const listener of this._listeners) {
      try { listener(snapshot); } catch {}
    }
  }
  async request(path, options={}) {
    let response;
    try { response=await this.transport(path,{cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(20000),...options}); }
    catch { throw new Error('连接未完成，输入已保留。请检查网络；若登录过期，请在新标签页重新登录后重试。'); }
    if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('登录可能已过期，请在新标签页重新登录后重试。');
    const data=await response.json();
    if (!response.ok) { const error=new Error(data.error || '操作失败，请重试。');error.status=response.status;throw error; }
    return data;
  }
  async load() {
    const loaded = await this.request('/api/bookmarks');
    this.document = loaded;
    this.confirmedDocument = structuredClone(loaded);
    this._syncedGen = this._syncGen;
    this.pendingOps = 0;
    this.syncError = null;
    this.syncState = 'idle';
    this._emit();
    return this.document;
  }
  async save(data) {
    if (this.saving) throw new Error('正在保存，请稍候。');
    this.saving=true;
    try {
      const saved=await this.request('/admin/api/bookmarks',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,version:this.document.version})});
      if (!Number.isSafeInteger(saved.version) || !Array.isArray(saved.categories) || !saved.links) throw new Error('没有收到有效保存回执，请重新加载确认。');
      this.document=saved;
      this.confirmedDocument=structuredClone(saved);
      this._syncedGen=this._syncGen;
      this.pendingOps=0;
      this.syncError=null;
      this.syncState='synced';
      this._emit();
      return saved;
    } finally { this.saving=false; }
  }
  /** 立即应用本地乐观更新并在后台串行合并写入云端（不阻塞界面继续操作）。 */
  commitOptimistic(nextDoc) {
    if (!this.document || !this.confirmedDocument) throw new Error('收藏尚未加载完成，请稍候。');
    const validated = validateDraft(nextDoc);
    this.document = { ...validated, version: this.confirmedDocument.version, updatedAt: this.document.updatedAt };
    this._syncGen += 1;
    this.pendingOps += 1;
    this.syncError = null;
    this.syncState = 'syncing';
    this._emit();
    return this.flush();
  }
  /** 排空待同步的本地变更；若已有请求在途则复用该轮，完成后自动合并后续变更。 */
  flush() {
    if (!this.hasPending || !this.confirmedDocument) return Promise.resolve({ ok: true, document: this.confirmedDocument });
    if (this._drainPromise) return this._drainPromise;
    const run = (async () => {
      try {
        while (this._syncedGen < this._syncGen) {
          const targetGen = this._syncGen;
          const draft = validateDraft(this.document);
          const baseVersion = this.confirmedDocument.version;
          this.saving = true;
          this.syncState = 'syncing';
          this.syncError = null;
          this._emit();
          const ack = await this.request('/admin/api/bookmarks', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'X-Ack': 'minimal' },
            body: JSON.stringify({ ...draft, version: baseVersion })
          });
          if (!Number.isSafeInteger(ack?.version)) {
            throw new Error('没有收到有效保存回执，请重新加载确认。');
          }
          const confirmed = Array.isArray(ack.categories) && ack.links
            ? ack
            : { ...draft, version: ack.version, updatedAt: ack.updatedAt || new Date().toISOString() };
          this.confirmedDocument = structuredClone(confirmed);
          this._syncedGen = targetGen;
          if (this._syncGen === targetGen) {
            this.document = confirmed;
            this.pendingOps = 0;
            this.syncState = 'synced';
          } else {
            this.document = { ...this.document, version: confirmed.version };
          }
          this.saving = false;
          this._emit();
        }
        return { ok: true, document: this.confirmedDocument };
      } catch (error) {
        const statusCode = error?.status || 0;
        const message = error?.message || '同步失败，请重试。';
        this.syncState = 'error';
        this.syncError = {
          message,
          status: statusCode,
          isConflict: statusCode === 409,
          isAuthError: statusCode === 403 || /登录/.test(message)
        };
        this.saving = false;
        this._drainPromise = null;
        this._emit();
        return { ok: false, error };
      } finally {
        this.saving = false;
        if (this._drainPromise === run) this._drainPromise = null;
      }
    })();
    this._drainPromise = run;
    return run;
  }
  /** 放弃未同步的本地乐观变更，回滚到最近一次云端已确认版本。 */
  rollback() {
    if (!this.confirmedDocument || this.saving) return false;
    this.document = structuredClone(this.confirmedDocument);
    this._syncedGen = this._syncGen;
    this.pendingOps = 0;
    this.syncError = null;
    this.syncState = 'idle';
    this._emit();
    return true;
  }
}
/** 从已保存数据生成独立草稿，避免失败时污染当前视图。 */
export function editDocument(current,kind,action,input) {
  const data=structuredClone(current);
  if (kind === 'link') {
    if (action !== 'delete' && !data.categories.some(c=>c.id===input.categoryId)) throw new Error('所属分类已不存在，请重新选择。');
    for (const id of Object.keys(data.links)) data.links[id]=data.links[id].filter(link=>link.id!==input.id);
    if (action !== 'delete') {
      const {categoryId,...link}=input;
      data.links[categoryId].push(link);
    }
  } else {
    if (action === 'delete') { data.categories=data.categories.filter(c=>c.id!==input.id);delete data.links[input.id]; }
    else {
      const index=data.categories.findIndex(c=>c.id===input.id);
      if (index<0) { data.categories.push(input);data.links[input.id]=[]; } else data.categories[index]=input;
    }
  }
  return data;
}
/** 计算指定分类下新增链接的推荐末尾排序号。 */
export function nextLinkOrder(current, categoryId) {
  const list = current?.links?.[categoryId] || [];
  let max = 0;
  for (const item of list) {
    const value = Number(item?.seq);
    if (Number.isFinite(value) && value > max) max = value;
  }
  return String(max + 1);
}
/** 计算指定标签页下新增分类的推荐末尾排序号。 */
export function nextCategoryOrder(current, page) {
  const list = (current?.categories || []).filter(category => category.page === page);
  let max = 0;
  for (const item of list) {
    const value = Number(item?.seq);
    if (Number.isFinite(value) && value > max) max = value;
  }
  return max + 1;
}
/** 解析一键收藏传入的 URL 参数，仅允许安全白名单协议。 */
export function parseQuickAddParams(search) {
  const params = new URLSearchParams(search || '');
  const rawUrl = (params.get('add_url') || params.get('url') || '').trim();
  if (!rawUrl) return null;
  let parsed;
  try { parsed = new URL(rawUrl); } catch { return null; }
  if (!isAllowedBookmarkProtocol(parsed.protocol) || parsed.username || parsed.password) return null;
  const rawTitle = (params.get('add_title') || params.get('title') || '').trim();
  return {
    url: parsed.href.slice(0, 2048),
    title: rawTitle.slice(0, 200)
  };
}
/** 生成拖到浏览器书签栏即可使用的一键收藏 Bookmarklet 脚本链接。 */
export function buildBookmarkletHref(origin) {
  let normalizedOrigin = 'https://nav.tidyuse.com';
  try {
    const parsed = new URL(origin);
    if (['http:', 'https:'].includes(parsed.protocol)) normalizedOrigin = parsed.origin;
  } catch {}
  return `javascript:(()=>{window.open(${JSON.stringify(normalizedOrigin + '/admin/?add_url=')}+encodeURIComponent(location.href)+'&add_title='+encodeURIComponent(document.title),'_blank','noopener')})()`;
}
/** 检查当前收藏中是否已存在相同网址，便于新增时提醒去重。 */
export function findExistingLinkByUrl(current, rawUrl) {
  const target = (rawUrl || '').trim();
  if (!target || !current?.categories || !current?.links) return null;
  const categoryNames = new Map(current.categories.map(category => [category.id, category.name]));
  for (const [categoryId, list] of Object.entries(current.links)) {
    for (const link of list || []) {
      if (link?.href === target) {
        return { link, categoryId, categoryName: categoryNames.get(categoryId) || '' };
      }
    }
  }
  return null;
}
/** 记录本机单条链接点击频次与最近点击时间（自动限制条数防止膨胀）。 */
export function recordLinkClick(usageMap, linkId, now = Date.now(), maxEntries = 200) {
  const id = String(linkId || '').trim();
  if (!id) return usageMap && typeof usageMap === 'object' ? { ...usageMap } : {};
  const next = {};
  if (usageMap && typeof usageMap === 'object') {
    for (const [key, entry] of Object.entries(usageMap)) {
      if (entry && typeof entry === 'object' && Number.isFinite(Number(entry.count)) && Number(entry.count) > 0) {
        next[key] = { count: Number(entry.count), lastUsed: Number(entry.lastUsed) || 0 };
      }
    }
  }
  const previous = next[id] || { count: 0, lastUsed: 0 };
  next[id] = { count: previous.count + 1, lastUsed: now };
  const entries = Object.entries(next);
  if (entries.length > maxEntries) {
    entries.sort((a, b) => b[1].count - a[1].count || b[1].lastUsed - a[1].lastUsed);
    return Object.fromEntries(entries.slice(0, maxEntries));
  }
  return next;
}
/** 根据本机点击统计筛选出仍存在的「最近常点」有效链接。 */
export function selectFrequentLinks(current, usageMap, limit = 8) {
  if (!current?.categories || !current?.links || !usageMap || typeof usageMap !== 'object') return [];
  const lookup = new Map();
  const categoryNames = new Map(current.categories.map(category => [category.id, category.name]));
  for (const [categoryId, list] of Object.entries(current.links)) {
    for (const link of list || []) {
      if (!link?.id || !link?.href) continue;
      let parsed;
      try { parsed = new URL(link.href); } catch { continue; }
      if (!isAllowedBookmarkProtocol(parsed.protocol)) continue;
      lookup.set(link.id, { ...link, categoryId, categoryName: categoryNames.get(categoryId) || '' });
    }
  }
  const ranked = [];
  for (const [id, stat] of Object.entries(usageMap)) {
    const record = lookup.get(id);
    const count = Number(stat?.count);
    if (!record || !Number.isFinite(count) || count <= 0) continue;
    ranked.push({ ...record, count, lastUsed: Number(stat?.lastUsed) || 0 });
  }
  ranked.sort((a, b) => b.count - a.count || b.lastUsed - a.lastUsed);
  return ranked.slice(0, limit);
}
/** 规范化主机名，便于把同站或同类型本地网址归到同一分类。 */
function hostnameOf(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'file:') return '__local_file__';
    if (!['http:', 'https:'].includes(parsed.protocol)) return '';
    return parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch { return ''; }
}
/** 根据已有收藏中同域名的分布，为新网址推荐最可能的所属分类。 */
export function suggestCategoryIdForUrl(current, rawUrl) {
  const host = hostnameOf(rawUrl);
  if (!host || !current?.categories || !current?.links) return null;
  const parts = host.split('.');
  const rootDomain = parts.length >= 2 ? parts.slice(-2).join('.') : host;
  const scores = new Map();
  for (const category of current.categories) {
    let score = 0;
    for (const link of current.links[category.id] || []) {
      const linkHost = hostnameOf(link?.href);
      if (!linkHost) continue;
      if (linkHost === host) score += 3;
      else if (rootDomain.length > 3 && (linkHost === rootDomain || linkHost.endsWith('.' + rootDomain))) score += 1;
    }
    if (score > 0) scores.set(category.id, score);
  }
  if (!scores.size) return null;
  let bestId = null, bestScore = -1;
  for (const [categoryId, score] of scores.entries()) {
    if (score > bestScore) { bestId = categoryId; bestScore = score; }
  }
  const matched = current.categories.find(c => c.id === bestId);
  return matched ? { categoryId: matched.id, categoryName: matched.name, score: bestScore } : null;
}
/** 组装弹窗顶部的一键快捷分类胶囊（推荐 > 最近使用 > 当前页高频分类）。 */
export function buildQuickCategoryChoices(current, options = {}) {
  const { suggestedId = '', recentIds = [], activePage = 'fragment-1', limit = 5 } = options;
  if (!current?.categories?.length) return [];
  const byId = new Map(current.categories.map(c => [c.id, c]));
  const picked = [];
  const seen = new Set();
  const push = (id, tag = '') => {
    if (!id || seen.has(id) || !byId.has(id) || picked.length >= limit) return;
    seen.add(id);
    const cat = byId.get(id);
    picked.push({ id: cat.id, name: cat.name, tag });
  };
  if (suggestedId) push(suggestedId, '推荐');
  for (const id of recentIds) push(id, '最近');
  const activePageCats = current.categories
    .filter(c => c.page === activePage)
    .sort((a, b) => (current.links?.[b.id]?.length || 0) - (current.links?.[a.id]?.length || 0) || Number(a.seq) - Number(b.seq));
  for (const cat of activePageCats) push(cat.id, '');
  for (const cat of current.categories) push(cat.id, '');
  return picked;
}
/** 按关键词筛选分类列表。 */
export function filterCategoriesByQuery(categories, query) {
  const needle = (query || '').trim().toLowerCase();
  if (!needle) return [...(categories || [])];
  return (categories || []).filter(c => String(c?.name || '').toLowerCase().includes(needle));
}
