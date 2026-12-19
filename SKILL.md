---
name: jinjin-youwei
version: 1.0.0
description: 规划或微调 1–7 日饮食，验算营养与花费，交付离线网页；也可把已有方案转为采购清单，或按用户要求记住饮食偏好。
---

## 定位与边界
AI 选食材、解释搭配，CLI 负责校验和算账，离线网页供用户微调。下文命令均接在 `node scripts/cli.mjs` 后（脚本相对本 Skill 定位，Node.js ≥18.15.0）。草案、网页和卡片放在包外。已有信息不重复问；仅在缺少关键约束时追问。

选品、验算只用 `cli.mjs`。禁止阅读 `scripts/` 源码或直接读取原始 `data/*.json`；禁止自写脚本跑组合穷举。先按正常三餐手配，再按校验偏差微调 1–2 轮，不为凑热量堆食物。

## 首次规划
- 先 `profile get`。若 `exists: false`，未给身高、体重或蛋白目标，且未要求按常规来、也不是仅提供性别时，先只问一句：「身高、体重是多少，想维持、减脂还是增肌？回『按常规来』可直接出参考方案。」给了年龄和性别但没给体征也先问；仅给性别则直接按常规来。
- 按常规时，只在草案 `profile` 补缺失值：女性 `gender: female, heightCm: 162, weightKg: 52`；男性 `gender: male, heightCm: 173, weightKg: 68`。均用 `activity: 1.39, goal: maintain`，保留已知年龄、目标等信息。性别未知时可用男性参考组作示例，注明假设，不推断本人性别。不混用两组参考值。`planSummary` 注明「按常规体征估算，可在网页右上角随时修改」。
- 合并档案与本次过敏项，一次筛选，例如 `catalog --clean --exclude-allergen 豆,奶`。本次过敏项还须写入草案顶层 `"restrictions":{"allergies":["豆制品"]}`，微调时从上下文补回本次限制，不写入长期档案。自建食物缺少配料表时仅核对名称，须提醒用户自行核实配料、包装及交叉污染风险。

## 任务路由
1. **新建**：按上方流程读取档案，按需读搭配指南；无过敏项用 `catalog --clean` 选品，写 1–7 天草案 → `validate --plan <draft.json>` → 通过后 `build-html --plan <draft.json> --out <方案.html>`。若宿主支持内联 HTML 卡片（如 WorkBuddy），构建成功后必须调用 `render-card --plan <draft.json>`，将预览卡片直接嵌入对话。交付网页并保留 `planPath` 供复用。
2. **局部微调**：以用户最新「复制给 AI」回传或历史 JSON 为准，只改指定部分，保留其他天、底盘与自定义食物。重新 validate → build-html，不覆盖原方案。若宿主支持内联 HTML 卡片（如 WorkBuddy），构建成功后必须用更新后的草案调用 `render-card --plan <draft.json>`，将新卡片直接嵌入对话。
3. **仅采购**：对已有 JSON 直接 `shopping-list --plan <planPath>`，原样给出分渠道清单，不重新排菜。按日期从 `~/.jinjin-youwei/plans/`（设置了 `JINJIN_DATA_DIR` 时为 `$JINJIN_DATA_DIR/plans/`）查找历史，多份不明确时先确认。
4. **个人偏好**：`profile get` 查看。仅用户明确要求记住或确认后才 `profile set`，例如「记住我不吃虾」用 `profile set --add-dislike 虾`，再读取核对。过敏与不喜欢分开。临时要求只用于本次选品，绝不改档案。仅明确要求清空时 `profile reset`。

## 输出与异常
WorkBuddy 用 `show_widget` 嵌入原卡片，不要把 HTML 作为正文或代码块复述。过敏限制也适用于底盘和调味料，例如豆制品过敏时提醒避开大豆油、酱油，改用已核实的替代品。

新建或微调的对话正文控制在 3–5 句短要点内：搭配逻辑、关键偏差或预警、食用成本与预计结账支出。已有卡片或网页时，禁止在正文重复罗列完整每日食材明细表。

校验非零退出时必须先修正再验，禁止绕过红线、擅改档案或交付错误网页。警告和未达标不等于硬错误，如实告知。缺价、缺规格或营养不全不猜测，不把食用成本当结账价。名称匹配不能替代过敏原核查；特殊病情请遵医嘱。

## 按需阅读
- [搭配、份量、草案与 CLI](references/planning.md)
- [商品信息提取与核验](references/extraction-spec.md)
