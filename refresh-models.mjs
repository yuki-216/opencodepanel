#!/usr/bin/env node
/**
 * 重建 models.html 的五轴评分快照。
 *
 * 快照只包含：
 *   - ModelDial 五轴评分（唯一无法在浏览器直连的数据）
 *   - Go → ModelDial 的显式映射与废弃别名
 *   - Console 前端公开的典型请求档案、5 小时窗口比例
 *
 * 模型清单、月度额度、token 单价、上下文等信息全部由页面打开时从
 * https://opencode.ai/inference/go/v1/models 实时获取，不进入快照。
 *
 *   node refresh-models.mjs
 *   node refresh-models.mjs --out data.json
 *   node refresh-models.mjs --radar-file overview.json --go-file console-go.html
 */

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const URLS = {
  overview: 'https://modeldial.com/data/overview.json',
  consoleGo: 'https://opencode.ai/console/go',
};

/** Go slug → ModelDial model_id；exact 必须通过健康检查，family 会标注参考分。 */
const MATCH = {
  'kimi-k3': ['k3', 'exact'],
  'kimi-k3.1-pro': ['k3.1-pro', 'exact'],
  'qwen3.8-max': ['qwen3.8-max', 'exact'],
  'grok-4.7': ['grok-4.7', 'exact'],
  'step-5-preview': ['step-5-preview', 'exact'],
  'qwen4-max': ['qwen4-max', 'exact'],
  'gemini-4-argon': ['gemini-4-argon', 'exact'],
  'glm-5.2': [null, 'none'],
  'kimi-k2.7-code': ['kimi-for-coding', 'family'],
  'deepseek-v4-pro': ['deepseek-v4-pro', 'exact'],
  'gpt-5.6-luna': ['gpt-5.6-luna', 'exact'],
  'glm-5.3': ['glm-5.3', 'exact'],
  hy4: ['hy4-dev', 'exact'],
  'hy4-flash': ['hy4-flash-dev', 'exact'],
  'step-5': ['step-5', 'exact'],
  'minimax-m3': ['MiniMax-M3', 'exact'],
  'mimo-v2.6-pro': ['mimo-v2.6-pro', 'exact'],
  'claude-haiku-5-5': ['anthropic/haiku-5.5', 'exact'],
  'minimax-m3.1-flash': ['MiniMax-M3.1-Flash', 'exact'],
  'gpt-6-luna': ['gpt-6-luna', 'exact'],
  hy3: [null, 'none'],
  'qwen3.7-plus': [null, 'none'],
  'qwen3.8-flash': ['qwen3.8-flash', 'exact'],
  'glm-5.3-flash': ['glm-5.3-flash', 'exact'],
  'longcat-2.5': ['LongCat-2.5', 'exact'],
  'mimo-v2.6-flash': ['mimo-v2.6-flash', 'exact'],
  'deepseek-v4.1-flash': ['deepseek-v4.1-flash-1214', 'exact'],
  // 高速版与同版本标准版是同一个模型，只是 OpenCode 提供了更快的服务档位，评分复用：
  // flash-fast 已是 1214 版；ultra-fast 仍停留在 1017 版（deepseek-flash）。
  'deepseek-v4.1-flash-fast': ['deepseek-v4.1-flash-1214', 'exact'],
  'deepseek-v4.1-flash-ultra-fast': ['deepseek-flash', 'exact'],
  'muse-spark-1.2-contributor': [null, 'none'],
  'muse-spark-1.3-contributor': ['muse-spark-1.3-contributor', 'exact'],
  'beam-free': [null, 'none'],
  'hungerg-free': ['qoder/hmodel', 'exact'],
  'hy4-flash-free': ['hy4-flash-dev', 'exact'],
  'iceman-contributor-free': [null, 'none'],
};

const NOTE = {
  'kimi-k2.7-code': '榜单为 Kimi K2.8 (Coding)，与 Go 的 K2.7 Code 版本不同',
  'glm-5.2': '榜单未收录 GLM-5.2',
  hy3: '榜单未收录 Hy3',
  'qwen3.7-plus': '榜单未收录 Qwen3.7 Plus',
  'muse-spark-1.2-contributor': '榜单只有 Muse Spark 1.3',
  'hungerg-free': '同一 HungerG 模型；Free 是 OpenCode 活动标识',
  'hy4-flash-free': '同一 HY4-flash 模型；Free 是 OpenCode 活动标识',
  'beam-free': '限时免费模型，榜单未收录',
  'iceman-contributor-free': '限时免费模型，榜单未收录',
  'deepseek-v4.1-flash-fast': '与 DeepSeek V4.1 Flash 同一模型，只是 OpenCode 的高速档位，复用其评分',
  'deepseek-v4.1-flash-ultra-fast': '与旧版 DeepSeek V4.1 Flash (1017) 同一模型，高速档位，复用其评分',
};

/** 正式模型存在时丢弃旧预览入口，避免重复行与未发布分数混入。 */
const RETIRED_ALIASES = { 'hy4-preview': 'hy4' };

async function get(url, label, { json = false } = {}) {
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 150000);
      const res = await fetch(url, {
        signal: ac.signal,
        headers: { accept: json ? 'application/json' : '*/*', 'user-agent': 'ocg-model-ledger/1.0' },
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      return json ? JSON.parse(text) : text;
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 1200 * (i + 1)));
    }
  }
  throw new Error(`${label} 抓取失败：${last?.message ?? last}`);
}

function buildFiveAxis(raw) {
  const hidden = new Set(raw.hiddenModelIds ?? []);
  const byModel = {};
  for (const e of raw.snapshot.entries) {
    const row = {
      cid: e.candidate_id,
      conn: e.connection_id,
      effort: e.reasoning_effort,
      backend: e.backend_score,
      frontend: e.frontend_score,
      knowledge: e.knowledge_score,
      aesthetic: e.aesthetic_score,
      maintain: e.maintainability_score,
      overall: e.overall_score,
    };
    (byModel[e.model_id] ??= []).push(row);
  }
  for (const id of Object.keys(byModel)) {
    byModel[id].sort((a, b) => (b.overall ?? -1) - (a.overall ?? -1));
  }
  return {
    batchId: raw.snapshot.batch_id,
    publishedAt: raw.snapshot.published_at,
    scoringRelease: raw.scoringRelease?.release_id ?? null,
    weights: raw.qualityScores?.weights ?? null,
    names: raw.displayNames ?? {},
    hiddenModelIds: [...hidden],
    byModel,
  };
}

/** 从 Console 构建产物提取官方典型请求档案与窗口比例，不读取额度表。 */
async function extractUsageModel(consoleHtml) {
  const chunks = [...new Set(consoleHtml.match(/\/console\/_build\/assets\/[a-zA-Z0-9._-]+\.js/g) ?? [])];
  const targets = chunks.filter((u) => /\/(go|landing-go-hero)-[A-Za-z0-9_-]+\.js$/.test(u));
  const out = { default: null, overrides: {}, fiveHourShare: null, source: null };

  for (const path of targets) {
    let js;
    try {
      js = await get('https://opencode.ai' + path, `Console chunk ${path}`);
    } catch {
      continue;
    }
    // 变量名在每次构建中都会变（曾出现 Er/Dr、Dr/Or、kr/Ar），因此按结构识别：
    // 默认档案形如 {input:800,cached:65e3,output:250}，覆盖表是键为模型名的对象。
    // 数字可能写成 65e3，解析前先展开科学计数法。
    const expand = (text) => text.replace(/(\d)e(\d)/g, '$1e$2');
    const parse = (text) => JSON.parse(
      expand(text).replace(/([{,])([A-Za-z0-9_$-]+):/g, '$1"$2":')
    );
    const sliceObject = (text, from) => {
      const begin = text.indexOf('{', from);
      if (begin < 0) return null;
      let depth = 0;
      let inStr = false;
      let esc = false;
      for (let i = begin; i < text.length; i++) {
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
          if (depth === 0) return text.slice(begin, i + 1);
        }
      }
      return null;
    };

    const defMatch = js.match(/\{input:\d+,cached:\d+e?\d*,output:\d+\}/);
    // 键可能带引号（"grok-4.7"）也可能不带（hy3），两种都要匹配。
    const overStart = js.search(/\{(?:"[^"]+"|[A-Za-z0-9_$.-]+):\{input:[^}]*\},(?:"[^"]+"|[A-Za-z0-9_$.-]+):\{input:/);
    const overRaw = overStart >= 0 ? sliceObject(js, overStart) : null;
    if (defMatch && overRaw) {
      try {
        out.default = parse(defMatch[0]);
        out.overrides = parse(overRaw);
        out.source = path;
      } catch (err) {
        console.warn(`用量常量解析失败：${err.message}`);
      }
    }

    const limit = js.match(/product:\`go\`[\s\S]{0,400}?fiveHoursFromFirstUseMicroCents:(\d+)n[\s\S]{0,200}?paidPeriodMicroCents:(\d+)n/);
    if (limit) {
      out.fiveHourShare = Number(limit[1]) / Number(limit[2]);
      out.source ||= path;
    }
  }
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : null;
  };
  const resolvePath = (value) => (/^([A-Za-z]:[\\/]|[\\/])/.test(value) ? value : join(HERE, value));
  const htmlPath = resolvePath(flag('--html') ?? 'models.html');
  const outPath = flag('--out') ? resolvePath(flag('--out')) : null;

  process.stdout.write('ModelDial 五轴评分 … ');
  const overview = flag('--radar-file')
    ? JSON.parse(await readFile(resolvePath(flag('--radar-file')), 'utf8'))
    : await get(URLS.overview, 'ModelDial overview.json', { json: true });
  const five = buildFiveAxis(overview);
  console.log(`${Object.keys(five.byModel).length} 个模型，${overview.snapshot.entries.length} 条配置`);

  process.stdout.write('Console 官方用量常量 … ');
  const consoleHtml = flag('--go-file')
    ? await readFile(resolvePath(flag('--go-file')), 'utf8')
    : await get(URLS.consoleGo, 'Console Go 页面');
  const usageModel = await extractUsageModel(consoleHtml);
  if (!usageModel.default || !usageModel.fiveHourShare) {
    throw new Error('未能提取 Console 用量常量；拒绝写入不完整快照');
  }
  console.log(`${Object.keys(usageModel.overrides).length} 个模型覆盖，窗口比例 ${usageModel.fiveHourShare}`);

  const missingExact = Object.entries(MATCH)
    .filter(([, [id, confidence]]) => confidence === 'exact' && (!id || !five.byModel[id]))
    .map(([slug]) => slug);
  if (missingExact.length) throw new Error(`显式精确映射失效：${missingExact.join(', ')}`);
  console.log(`映射健康检查通过：${five.hiddenModelIds.length} 个未发布配置已排除`);

  // 页面只保留浏览器拿不到的数据：手工映射、备注、Console 用量常量。
  // 五轴评分改由 Cloudflare Worker 代理实时提供，不再写入页面或同源文件。
  const data = {
    schema: 3,
    builtAt: new Date().toISOString(),
    match: MATCH,
    notes: NOTE,
    retiredAliases: RETIRED_ALIASES,
    usageModel,
  };
  const payload = JSON.stringify(data);

  if (outPath) {
    await writeFile(outPath, JSON.stringify(data, null, 2), 'utf8');
    console.log(`已写出 ${outPath}`);
    return;
  }

  let html = await readFile(htmlPath, 'utf8');
  const re = /(<script id="ledger-data" type="application\/json">)[\s\S]*?(<\/script>)/;
  if (!re.test(html)) throw new Error(`${htmlPath} 中找不到 ledger-data 区块`);
  html = html.replace(re, `$1${payload.replace(/<\/script/gi, '<\/script')}$2`);
  await writeFile(htmlPath, html, 'utf8');
  console.log(`已注入 ${htmlPath}（${(payload.length / 1024).toFixed(1)} KB）`);
}

main().catch((error) => {
  console.error(`\n失败：${error.message}`);
  process.exit(1);
});
