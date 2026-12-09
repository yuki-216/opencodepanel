/**
 * OC Go 模型账本 · ModelDial 五轴评分代理
 *
 * 背景：https://modeldial.com/data/overview.json 没有 CORS 头，浏览器直连会被
 * 同源策略拦下（服务器照常返回数据，只是浏览器不给页面脚本读）。本 Worker 在
 * Cloudflare 边缘替浏览器抓取，裁剪后加 CORS 头返回。
 *
 * 为什么裁剪：完整文件约 1.9 MB，其中 evidence / subaxes / metrics 占绝大部分，
 * 页面只需要 snapshot.entries 的 11 个字段。只解析 snapshot 子块（约 80 KB）可以把
 * CPU 压到免费版 10 ms 额度以内，完整 JSON.parse 会超（实测 17 ms）。
 *
 * 部署：Workers & Pages → Create → Start with Hello World! → 粘贴本文件 → Deploy。
 */

const SOURCE = 'https://modeldial.com/data/overview.json';
const CACHE_TTL = 1800; // 边缘缓存 30 分钟，减少回源
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Content-Type': 'application/json; charset=utf-8'
};

/** 从 start 起做括号配对，返回匹配的 '}' 下标；跳过字符串内部。 */
function matchBlock(text, start) {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function matchArray(text, start) {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** 定位 `"key":{` 并只解析该子块，避免整体 JSON.parse。 */
function parseObjectAt(text, key) {
  const at = text.indexOf(`"${key}":`);
  if (at < 0) return null;
  const start = text.indexOf('{', at);
  if (start < 0) return null;
  const end = matchBlock(text, start);
  if (end < 0) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch (_) {
    return null;
  }
}

function parseArrayAt(text, key) {
  const at = text.indexOf(`"${key}":`);
  if (at < 0) return null;
  const start = text.indexOf('[', at);
  if (start < 0) return null;
  const end = matchArray(text, start);
  if (end < 0) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch (_) {
    return null;
  }
}

function withCors(body, extra) {
  return new Response(body, { headers: { ...CORS, ...(extra || {}) } });
}

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...CORS,
          'Access-Control-Allow-Methods': 'GET, OPTIONS',
          'Access-Control-Max-Age': '86400'
        }
      });
    }

    const cache = caches.default;
    const cacheKey = new Request(SOURCE, { method: 'GET' });
    const hit = await cache.match(cacheKey);
    if (hit) return withCors(hit.body, { 'X-Cache': 'HIT' });

    let text;
    try {
      const res = await fetch(SOURCE, {
        headers: { accept: 'application/json', 'user-agent': 'ocg-model-ledger/1.0' },
        cf: { cacheEverything: true, cacheTtl: CACHE_TTL }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      text = await res.text();
    } catch (err) {
      return withCors(JSON.stringify({ error: 'upstream failed', detail: String(err) }), {
        'X-Cache': 'ERROR'
      });
    }

    const snapshot = parseObjectAt(text, 'snapshot');
    // 结构变化时退化为原样透传，保证不返回坏数据。
    if (!snapshot || !Array.isArray(snapshot.entries) || !snapshot.entries.length) {
      return withCors(text, { 'X-Cache': 'RAW', 'Cache-Control': 'public, max-age=600' });
    }

    const names = parseObjectAt(text, 'displayNames');
    const hidden = parseArrayAt(text, 'hiddenModelIds');

    const payload = JSON.stringify({
      batch: snapshot.batch_id,
      publishedAt: snapshot.published_at,
      names: names || {},
      hidden: hidden || [],
      entries: snapshot.entries.map(function (e) {
        return {
          m: e.model_id,
          c: e.candidate_id,
          n: e.connection_id,
          r: e.reasoning_effort,
          b: e.backend_score,
          f: e.frontend_score,
          k: e.knowledge_score,
          mc: e.mainline_closure_score,
          a: e.aesthetic_score,
          t: e.maintainability_score,
          o: e.overall_score
        };
      })
    });

    const out = withCors(payload, {
      'X-Cache': 'MISS',
      'Cache-Control': 'public, max-age=1800'
    });
    await cache.put(cacheKey, out.clone());
    return out;
  }
};
