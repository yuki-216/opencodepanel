# OCG · OpenCode Go 控制台

两页静态站点，无后端、无构建步骤：

- **配额总览**（`index.html`）— 读取 OpenCode Go 的三个用量窗口；本地 30 节点采样做历史图，按本窗口已过时间比例给出重置时用量预估，并把 5H→周、周→月的剩余预估折算叠加。
- **模型账本**（`models.html`）— Go 订阅下每个模型的月度调用次数 × ModelDial 五轴评分，按调用次数换算性价比。

线上：<https://yuki-216.github.io/opencodepanel/> · 仓库：<https://github.com/yuki-216/opencodepanel>

## 快速开始

1. 直接打开 `index.html`，或部署后访问。
2. 点「用演示数据预览」先看界面（`?demo=1`，不联网）。
3. 点「连接并读取」，粘贴 OpenCode Console 的个人 API key（`oc_sk_...`）。
   - key 只保存在本机浏览器（勾选「记住」用 localStorage，否则 sessionStorage）。
   - key 只会发送到 `https://opencode.ai/inference/go/v1/usage`。
   - 预估按「本窗口已用百分比 ÷ 已过时间」折算，通常打开即有；窗口刚开始的 1 分钟内显示「数据不足」。历史节点会边用边填。

## 部署到 GitHub Pages

1. 新建仓库，把 `index.html` 放在仓库根目录。
2. Settings → Pages → Build and deployment → Source: **Deploy from a branch**。
3. Branch 选 `main`，目录选 `/ (root)`，保存。
4. 打开 `https://<user>.github.io/<repo>/`。

也可以直接把文件夹拖到 Cloudflare Pages / Netlify / Vercel，零配置。项目没有构建步骤。

## 数据与限额

- 官方文档：<https://opencode.ai/docs/console/go/#usage>
- `GET https://opencode.ai/inference/go/v1/usage`，请求头 `Authorization: Bearer <key>`。
- 返回 `rolling`（5 小时）、`weekly`、`monthly` 三个 meter：`status`（`ok` / `rate-limited`）、`percent`、`resetsAt`。
- 5 小时窗口 = 月额度的 20%，每周 = 50%，每月 = 100%。
- 滚动窗口在第一次请求后开始计时；每周一 00:00 UTC 重置；月度按付费周期重置。
- API 只返回百分比，不返回美元金额，也没有历史接口；历史由 dashboard 本地采样（每窗口 30 个等距节点）。

## 预测口径

- 每次成功刷新时，把三个窗口的百分比写入本地 `localStorage` 的 `ocg.history`。
- 每个窗口按窗口时长平均分成 30 个节点；一次采样落在哪一段，就填该段起点节点，只记录这一段里第一次采到的值（后续采样不覆盖）。
- 节点最多 90 个（3 窗口 × 30）；历史只在页面打开时采样，重新打开会沿用同一窗口（`resetsAt` 相同）的节点。
- 图表实线是这些节点（节点时间 + 第一次采到的百分比），横轴是窗口起点 → 重置的真实时间；「现在」标在最后一个采样点。
- 预估不再用节点回归：每个窗口按「本窗口已用百分比 ÷ 已过时间」得到平均速度，从当前点线性外推到重置（原始按比例算法）。窗口刚开始的 1 分钟内显示「数据不足」。
- 「窗口折算」以本窗口已用为底，画三段：
  - 已用；
  - 当前速度预估 = 短窗口速度 × `min(短窗口重置, 本窗口重置) - 现在` × 额度比例（5H→周 ×0.4，周→月 ×0.5）；
  - 折算上限位置 = 已用 + `(100 - 短窗口已用) × 额度比例`，超过本窗口上限时截到 100%；第三段从预估末端画到这个位置；
  - 预估不会超过短窗口剩余上限；超过本窗口上限时标「封顶」；
  - 已用部分不重复计入；折算上限之外的空槽不再画成一段；
  - 折算上限只覆盖当前短窗口的剩余额度；短窗口重置后的新额度不在其中。
- 每组的下面一条是目标窗口从起点到重置的时间轴，圆点标出当前时间。
- 「预计重置时」超过 100% 是线性外推的占比，状态仍按限额判为「将打满」。
- 月度窗口按一个日历月估算；卡片预估和窗口折算都是线性外推，实际会波动，不构成额度保证。

## 交互

- 「窗口折算」的用量轴直接标出 0%、已用、预估结束、折算上限、100% 的坐标；图例只保留文字。
- 悬浮用量条上的色块：显示该段增量，并高亮对应图例（已用 / 折算 / 折算上限）。
- 悬浮三个窗口图表的采样点：显示该点时间与已用百分比。
- 100% 坐标只显示数字，不写「上限」。

## 模型账本（models.html）

第二个页面，统计 Go 订阅下每个模型的额度与性价比。与配额页共用同一套暗色主题和顶部导航，通过 `./` 与 `models.html` 互相跳转。

### 数据来源

| 数据 | 端点 | 浏览器可达 |
|---|---|---|
| 模型清单 + 月度额度 + 单价 | `opencode.ai/inference/go/v1/models` | ✅ `ACAO: *`，免鉴权 |
| 三轴评分 | `modeldial.com/api/v1/radar/latest.json` | ✅ `ACAO: *`，免鉴权 |
| 五轴评分 | `modeldial.com/data/overview.json` | ❌ 无 CORS，脚本抓 |
| Console 值对账基准 | `opencode.ai/console/go` | ❌ 无 CORS，脚本抓 |

页面只保留浏览器拿不到的数据，其余全部实时获取：

1. **本地缓存（24 小时）**：首次成功拉取后，模型接口响应与五轴评分一起写入
   `localStorage['ocg.models.cache.v3']`。24 小时内再次打开直接渲染缓存，**不发任何网络请求**；
2. **五轴评分**：由 Cloudflare Worker 代理实时提供（见下节），代理裁剪到约 24 KB；
3. **额度与单价**：`opencode.ai/inference/go/v1/models` 有 CORS，直接拉取；
4. **调用次数**：用内嵌的 Console 用量档案现场计算（该档案浏览器抓不到，见下文）；
5. **模型映射**：`match` 表内嵌在页面里，是纯人工维护的对应关系。

**手动更新**：工具栏「立即更新」是唯一刷新入口，跳过缓存重新拉取全部数据。

**缓存失效规则**：缓存记录页面快照的 `builtAt` 作为版本号，页面重新部署后旧缓存自动作废；
缓存损坏、写入失败或缺少五轴数据时自动重新联网。

### 页面内嵌的两块数据

`models.html` 里保留了一个约 3.4 KB 的 JSON 块，只含浏览器拿不到的内容：

- **`usageModel`** —— Console 前端硬编码的「典型请求档案」：
  默认 `{input: 800, cached: 65000, output: 250}`，另附 28 个模型的覆盖值。
  API 只给月额度和 token 单价，**没有调用次数**，必须靠这份档案换算：
  `单次成本 = (input×输入价 + cached×缓存价 + output×输出价) ÷ 1M`，
  `5h 次数 = round3(20% × 月额度 ÷ 单次成本)`。Console 页面无 CORS，只能由 Actions 抓取。
- **`match`** —— Go slug 到 ModelDial model_id 的人工对应表，附带 `exact` / `family` / `none`
  置信度。命名差异很大（如 `hungerg-free` 对应 `qoder/hmodel`），无法自动匹配。

### 刷新映射与用量常量

五轴评分已改由代理实时提供，页面里只剩两块需要定期更新的静态数据：`match` 映射表和
`usageModel` 用量档案。它们由 GitHub Actions 每天刷新
（`.github/workflows/refresh-models.yml`，UTC 2:30），有变化才提交并触发 Pages 重新部署。
GITHUB_TOKEN 的提交不会触发其他 Action（防循环），但 Pages 的分支部署正常工作。

本地手动刷新：

```bash
node refresh-models.mjs              # 抓线上并写回 models.html
node refresh-models.mjs --out d.json # 只导出 JSON 检查
```

脚本会抓 ModelDial 的 `overview.json` 做映射健康检查（任何 `exact` 映射失效就中止），
再抓 Console 页面提取用量档案。**Console 构建产物会不定期改变量名**，提取逻辑按数据结构
识别而非变量名；数字可能写成 `65e3`，解析前会展开科学计数法。

模型改名或新增时，先改 `MATCH` 表再运行脚本；映射失效会让工作流失败，而不是静默写入坏数据。

> GitHub 会在仓库 60 天无活动后停用 schedule；机器人提交本身算活动，正常不会触发停用。

### 性价比口径

页面主表按 **5 小时调用量**排序；工具栏可切换为五轴综合分或性价比：

```
5h 调用次数 = round3(20% × 月额度 ÷ 单次请求成本)
单次请求成本 = (输入×输入价 + 缓存×缓存价 + 输出×输出价) ÷ 1M
性价比 = 五轴综合分 × 额度归一化系数
```

额度归一化：`(5h次数 - 当前最小值) / (当前最大值 - 当前最小值)`。调用量跨度约 460 倍，对数会压成约 2 倍；归一化完整映射到 0–1，再乘五轴综合分，避免分数差异盖过额度。免费模型调用量按 ∞ 显示。

**调用次数的官方算法（已找到并逐模型验证）**：Console 把「典型请求」token 档案
内置在前端代码里——默认档案 `Er = {输入 800, 缓存 65000, 输出 250}`，另附 27 个模型的
覆盖表 `Dr`（如 Kimi K3 = 1050/76500/300），加上各档位窗口比例（Go/Go Plus 均为 20%）。
本页每次运行从 Console 代码重新提取这批常量，再按实时额度与单价现场计算：

```
单次成本 = (输入×输入价 + 缓存×缓存价 + 输出×输出价) ÷ 1M
5 小时次数 = round3(20% × 月额度 ÷ 单次成本)
```

按此复现 Console 页面：**27 个模型两档全部精确吻合**（含 3 位有效数字舍入），
唯一出入是已知冲突的 kimi-k3.1-pro。发现过程：先试过纯价格回归（中位误差 11%，
90 分位 30%），怀疑有按模型的隐藏假设——果然在 Console 的构建产物里找到了答案。
调用次数完全采用实时 API 的月额度与单价；Console 页面缓存值不参与计算。

### 模型映射审计

当前 Go 聊天模型逐一核对 ModelDial 的 68 个模型：23 个有对应评分，6 个确实无记录
（GLM-5.2、Hy3、Qwen3.7 Plus、Muse Spark 1.2 Contributor、Beam Free、Iceman Contributor Free）。
匹配策略：**显式精确映射优先 → 名称规范化完全相等自动匹配 → 仍无结果才标无评分**。
自动匹配必须返回 `displayNames` 的**键**（ModelDial model_id）而不是显示名，否则评分表按 ID 索引会查不到。
`hy4-flash` / `step-5` 已补显式映射，避免榜单改名后掉成无评分。
规范化会去掉括号日期（1017/0910）、Contributor/Free 包装词与空格标点，但保留版本号，避免误配。
脚本内置健康检查：任何 `confidence: exact` 的显式映射在榜单中不存在就立即失败，Actions 不会静默提交坏数据。

快照（schema 2）只保存五轴评分、显式映射/废弃别名、Console 官方用量常量，约 32KB；
模型清单、月度额度、token 单价、上下文等信息全部在浏览器打开时从实时 API 组装，不再写入快照。

Hy4 preview 是旧预览残留，正式 Hy4 同时存在时整行移除；ModelDial `hiddenModelIds` 中的未发布配置一律不作为评分来源。Hy4 只采用正式 `hy4-dev` 的 54.68 分。

HungerG Free 与榜单 `qoder/hmodel` 是同一模型（mac-gateway 渠道，max 档，五轴 55.04），标为精确映射；Free 只是 OpenCode 的活动标识。Hy4 flash Free 同理。Kimi K2.7 Code 对应榜单 Kimi K2.8 (Coding)，也属跨版本参考。

### 选择模型并导入 ZCode

1. 表格第一列是复选框，表头复选框只全选**当前筛选后可见**的模型。
2. 勾选状态独立保存：搜索、排序、切换同系列显示或基准筛选不会清空已选模型。
3. 点击「导出 OC Go（N）」下载 `oc-go-models.json`，其中：
   - 供应商 ID 为 `oc-go`，显示名为 `OC Go`，与 ZCode 预设供应商分开；
   - 不设置 `templateId`，避免继承 ZCode 内置模板的不可删除预设模型；
   - 模型配置来自实时 API 的能力字段；**默认不包含 API Key**，仅在你显式勾选「包含 API Key」时附带。
4. 点击「下载导入工具」获取 `OC-Go-导入工具.zip`，解压后双击「导入-OC-Go配置.bat」，选择刚下载的 JSON。也可直接使用仓库根目录的 BAT。
5. 导入器自动定位 ZCode 个人供应商配置：
   - 优先使用 `ZCODE_PERSONAL_PROVIDER_CONFIG_FILE`；
   - 否则回退到 `~/.zcode/v2/provider_config.json`；
   - 可通过 `-ConfigPath` 参数覆盖。
6. 合并规则固定，不提供额外选项：
   - `oc-go` 不存在 → 新建供应商；
   - `oc-go` 已存在 → 按 `modelId` 补充或更新模型，不删除未勾选模型；
   - 不修改、不迁移 `opencode-go-chat` 等既有供应商，也不改子代理配置；
   - `oc-go` 是独立的新供应商；是否携带 Key 由导出选项显式决定。
   - 写入前备份供应商配置，临时文件同目录原子替换；
   - 检测到导入期间配置被其他程序修改则取消写入。
7. 重启 ZCode 或新建会话后生效。

**API Key 导出**：

- 默认不导出 Key，`provider.access` 不会出现在 JSON 中。
- 只有先在配额页连接并保存 Key，导出区的复选框才可用；勾选后，本次 JSON 会从同源浏览器存储读取 Key，写入 `provider.access.apiKey`。
- **导出的 Key 是明文**。请勿上传、分享或提交包含 Key 的 JSON；不需要时保持不勾选，导出后及时删除文件。
- 导入时，JSON 含非空 Key 才覆盖 `oc-go` 的现有 Key；不含 Key 则保留现有 Key，不会清空。
- 网页下载的 ZIP 只含 BAT、PowerShell 与使用说明，不含用户 Key，也不包含模型 JSON。

也可在 PowerShell 中执行：

```powershell
.\导入-OC-Go配置.bat
# 或指定文件与配置路径
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\import-oc-go.ps1 `
  -JsonPath .\oc-go-models.json -ConfigPath "$env:USERPROFILE\.zcode\v2\provider_config.json"
```

> 导入器使用 Windows 自带的 Windows PowerShell 5.1，无需安装 Node 或 Python。
> 建议先关闭 ZCode 再导入，避免运行态配置覆盖或并发修改。

### 限制信息与宣传过滤

模型接口的 `go.limited_regions`、`go.monthly_usage === null`（限时免费）、`go.training`
被转换为独立「限制」提示，只有存在限制时才显示。API 的 `description` 属于供应商宣传文案，
不进入页面数据、也不展示；模型规格与能力仍全部来自结构化字段。

### 模型能力

展开模型明细可查看实时 API 返回的 `modalities` 与 `capabilities`：

- Video / Audio / Image / PDF：按输入 MIME 前缀与 `application/pdf` 判断
- Reasoning / Tools：按 `capabilities.*.supported` 判断
- Text：同时检查输入与输出是否包含 `text`
- Reasoning effort：直接展示 API 返回的支持档位

支持项使用荧光绿 SVG 图标与 Input/✓/Input & Output 状态，不支持项淡化；
每组带完整 `aria-label`，SVG 本身 `aria-hidden`，不依赖颜色单独传达状态。

### 基准模型筛选

每行模型名旁的「设为基准」可指定唯一基准（slug 与名称重复，已不再显式展示）。点击模型行任意非按钮区域即可展开/收起明细；右侧三角保留为键盘可达入口。展开明细包含额度、榜单原始配置、模型规格、模型能力，不再重复展示六维对比。（再点一次取消，或选另一行切换）：

- 无评分模型在基准模式下直接隐藏；其余只比较**五轴综合分 + 5 小时调用量**两维，两维都不优于基准的模型隐藏
- **基准比较发生在两轮筛选之后**：开启「隐藏落败」时，先做同系列初筛，再按「落败口径」复筛（全面 = 全库六维；综合 = 只看综合分与 5 小时调用量），只在幸存模型里与基准对比（仅全面落败口径）；切换「全部显示」时才对全表比较。不会拿已被全面压制的模型去和基准比
- 「设基准」只在**全面落败**口径下提供：综合落败已按综合分 + 调用量做全库二维帕累托筛选，基准比较基本被覆盖。切到综合落败时按钮隐藏、基准比较暂停，切回全面落败后恢复
- **五轴任一单项（后端/前端/自主交付/审美/可维护）为全表最高的模型豁免**；并列最高时都算冠军，可同时豁免
- 单项冠军有「单项冠军」标签，只有实际夺冠的那一轴标绿（不再整行五轴全绿）；相对基准落败者标「低于基准」
- 无评分模型不能设为基准；搜索/排序不影响冠军判定（按全表有效评分计算）

### 数据标注

- **同系列** — Go 上的模型与榜单记录版本不同（如 K2.7 Code 对 K2.8 Coding），分数仅供参考。
- **未发布** — ModelDial 的 `hiddenModelIds` 里、榜单页不展示的配置，分数不参与最高分统计，排序时始终沉底。
- **全面落败（默认隐藏，两轮筛选）** —
    1. **初筛（同系列双维）**：去掉版本号与档位后缀后前缀相同的模型里，存在综合分与 5 小时调用量均不低于对方且至少一项严格更优者时，被压制者隐藏。无评分模型在该维直接视作落败，所以同系列里有评分的更高版本（综合、调用量都不差）或调用量更大的型号都能把它压掉；免费档调用量按 ∞ 计（如 Hy3 被 Hy4 flash 压制）；
    2. **复筛（全库六维）**：初筛幸存者里，五轴分项（后端/前端/自主交付/审美/可维护）+ 5 小时调用量共六维全面不高于任一幸存者且至少一项严格更优时，也隐藏（不限同系列，如 Step 5 Preview 被 Kimi K3.1 Pro 压制）。
    两轮之后留下的模型构成六维帕累托前沿——每个对其他模型至少有一维胜出。工具栏「同系列」可切换全部显示。
- **综合落败** — 工具栏「落败口径」切到「综合落败」时，复筛只比较**综合分与 5 小时调用量**，不再看五轴细则；同系列初筛同样只按这两维。五轴单项冠军仍保留，不会被隐藏。适合快速看“总分和额度都不占优”的模型。

### 许可

五轴评分来自 [ModelDial Radar](https://modeldial.com/radar)，采用 CC BY 4.0 许可，本页已二次加工并在页脚署名。

## Cloudflare Worker 代理（可选）

`overview.json` 无 CORS 头，浏览器不能直读。`cloudflare/overview-proxy.js` 是一个
Workers 代理：在边缘抓取、裁剪到约 24 KB、加 CORS 头返回。

### 为什么只解析子块

完整文件约 1.9 MB，其中 `evidence`、`subaxes`、`metrics`、`productEvaluations`
占绝大部分。Worker 免费版 CPU 上限 10 ms：

| 做法 | 实测 CPU |
|---|---|
| 完整 `JSON.parse` | 17.5 ms ❌ |
| 只扫出 `"snapshot":{...}` 再解析（80 KB） | 4.2 ms ✅ |

代理输出 17–24 KB，比原始 247 KB（gzip）缩小约 85 倍。结构变化时自动退化为原样透传。

### 部署

1. Cloudflare Dashboard → **Workers & Pages** → **Create**
2. 选 **Start with Hello World!**
3. 粘贴 `cloudflare/overview-proxy.js` 全文 → **Deploy**
4. 得到 `https://<name>.<subdomain>.workers.dev`

### 接入页面

把地址填进 `models.html` 的 `FIVE_AXIS_PROXY`：

```js
var FIVE_AXIS_PROXY = 'https://ocg-overview.your-subdomain.workers.dev';
```

**这个地址是五轴评分的唯一来源，留空则页面无法显示评分。**

- **首次打开或缓存过期**：请求代理，拿到评分后写入 24 小时缓存；
- **24 小时内再次打开**：直接用缓存，不请求代理；
- **点「立即更新」**：跳过缓存，重新请求代理；
- **代理失败**：页面仍显示额度与单价，但评分列留空并提示不可用。

免费额度：100,000 请求/天、10 ms CPU、无需信用卡。`caches.default` 额外缓存 30 分钟。

> `workers.dev` 在中国大陆的可达性不稳定，部署后请实测。

## 安全说明

- 页面无后端、无 analytics、无第三方脚本或 CDN；CSP 只允许连接 `https://opencode.ai`。
- 模型账本页会额外请求 `https://modeldial.com`（公开评分数据，无需凭证）。
- key 存在浏览器 localStorage/sessionStorage，同 origin 的脚本可读。建议：
  - 给面板使用独立子域（Cloudflare Pages/Netlify 每个项目一个子域），或自定义域名；
  - GitHub Pages 的 project site 共享 `username.github.io` origin，同账号的其他项目也能读到同一份 localStorage；
  - 如果 Console 支持多 key，给面板单独建一个，方便随时吊销；
  - 共用设备上取消「记住」，用完点右上角菜单 →「断开并清除 key」。
- 本地历史 `ocg.history` 最多 90 个点（3 窗口 × 30），只含节点时间与百分比，不含 key；清掉用浏览器站点数据（或删除该键）。
- 模型账本默认不会读取 Key 用于导出；只有用户主动勾选「包含 API Key」时才读取同源已保存 Key 并生成明文 JSON。导出的文件不属于安全存储，请自行妥善保管。
- 如果不想让 key 进浏览器：需要一个本地 bridge（本机 Node 进程读取 `~/.zcode/v2/provider_config.json` 并代理 usage 接口），本版本未包含。

## 文件

- `index.html` — 配额总览（HTML/CSS/JS 内联，单文件）。
- `models.html` — 模型账本（HTML/CSS/JS + 3.4 KB 映射与用量常量，单文件）。
- `refresh-models.mjs` — 重建映射与用量常量：抓 ModelDial 做映射健康检查，抓 Console 提取用量档案，注入 `models.html`。
- `cloudflare/overview-proxy.js` — 五轴评分代理（Workers 免费版，裁剪到约 24 KB）。
- `导入-OC-Go配置.bat` / `import-oc-go.ps1` — Windows 双击导入器，自动创建或补充 `OC Go` 供应商。
- `.github/workflows/refresh-models.yml` — 每天自动刷新快照的工作流。
- `README.md` — 本文件。

## 说明

- 非 OpenCode 官方项目；接口若变更，页面会提示「返回格式无法识别」并保留原始响应。
- 终端里的 `ocg` 命令不受影响，仍然是独立的 PowerShell 快捷命令。
- `?demo=1` 进入演示模式，使用 30 个合成节点，不发起网络请求。
