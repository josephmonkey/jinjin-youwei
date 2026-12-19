# 排餐与交付

## 选品

先读 `profile get` 的 basics、restrictions、preferences。无档案时默认热量仅作参考，不能当用户真实需求；仅给蛋白目标时不为补热量堆主食。渠道、预算、烹饪方式、备注和临时限制由 AI 筛选。`catalog --clean --channel 盒马,日常食物 --exclude 虾` 返回 ID、计量模式、份量候选、风险标签和每默认份营养。过敏用 `catalog --clean --exclude-allergen 豆,奶`，过滤名称、原名、配料和缺配料项。临时过敏填草案顶层 `restrictions.allergies` 数组，与档案合并校验。关键词不能覆盖所有别名和交叉污染，食用前仍须核对包装。

先按三餐手配一版：不过敏时可用蛋奶打底，每日轮换主蛋白，配适量主食蔬果。单日水果通常 ≤ 2 份。200g 酸奶碗、150g 虾仁袋等单人小包装优先整份，重量模式填实际克数。跑 `validate` 后按精确偏差微调 1–2 轮；不为凑 TDEE 堆水果。仍有软偏差如实说明，硬错误必须修正。

- `veggieOilSalt: true` 已含 400g 家常蔬菜，通常无需再选 `generic-broccoli`。爽口配菜可少量选黄瓜或圣女果，避免单日蔬菜叠加到 600g 及以上。
- 底盘米饭默认 `medium`（300g），仅体重较大或明确增肌时选 `large`（450g）。额外主食最多 1 种，按正常单人份（如生燕麦 25–50g 或甜玉米 1 根）。正常食量下热量略低于 `kcalMin` 可保留，在交付摘要中如实提示；不得为凑下限把米饭调到最大档或堆燕麦、玉米。
- 稳定项：蛋、奶、无糖酸奶等可重复。轮换项：鱼、虾、禽、瘦畜肉、豆制品；相邻日主料尽量不同，长方案兼顾在保质期内用完大包装。补足项：少量豆、蛋、奶或低盐肉类，不用深加工零食凑数。
- 每天单独看 `proteinPreferredRange`（目标的 95%–110%），不以多日平均掩盖不足。同日已有高蛋白标品组合（如 200g 鳕鱼 + 200g 希腊酸奶）时，避免再加蛋奶使蛋白超出优选范围。多日方案尽量均衡各天自选花费，避免某天花费达到其他天的 3–4 倍。
- `proteinRange` 是更宽的容差，不等于用户指定下限。先排除 `unreliableEntries`，再优化脂肪、钠、碳水和热量。`sodiumMaybeHigh` 提醒「钠可能偏高」。
- `legalQtys` 为建议候选。count 填整数件，不是克；重量档按克或毫升，低于 15 会被拦截，请核对是否误填份数。带骨、带壳食物说明购买重量，不当成净肉。具体替换与份量调整先验算再建议。

## 草案格式

```json
{
  "profile": {"proteinTargetOverride": 90},
  "planSummary": "鸡蛋和奶打底，鳕鱼搭配豆腐。",
  "days": [{"baselineState":{"riceLevel":"medium","veggieOilSalt":true},"selections":{"generic-egg":2,"generic-whole-milk":1,"hema-msc-cod-loin-200g":200,"generic-firm-tofu":100}}],
  "customFoods": []
}
```

省略 profile 时沿用档案。底盘米饭为 none/small/medium/large，蔬菜油盐为布尔值；不计底盘价格。自定义食物用唯一 id、name、unit 和每份 protein、kcal，可加 fat、carb、sodium、price。回传可直接用包含 JSON 代码块的文本文件作为 `--plan`。网页本地编辑不会自动回写 CLI 历史。

`validate` 标准输出为 JSON；检查 errors、warnings、days 和 summary。差值为实际减目标或上限，钠按区间。`ok` 仅代表硬校验通过，`passed` 看蛋白容差及告警，热量另看 kcalStatus。成本和结账均只含已计价项。

## 对话交付

新建和局部微调均在 `build-html` 成功后交付网页。若宿主支持内联 HTML，必须用同一份草案调用 `render-card --plan <draft.json>`，将返回的无脚本 HTML 片段直接嵌入对话（WorkBuddy 用 `show_widget`），不要贴源码或代码块。正文只写 3–5 句短要点，说明搭配逻辑、关键偏差或预警、食用成本和预计结账支出。有卡片或网页时不重复列出完整每日食材明细表。

## 外置数据

数据目录为 `~/.jinjin-youwei/`（可用 `JINJIN_DATA_DIR` 覆盖）。成功构建自动保存 `plans/日期-唯一编号.json`。`profile set --json <patch.json>` 部分更新 basics、restrictions、preferences；未传入字段保留原值，传入的数组字段会整体替换对应列表。例如传入 `restrictions.allergies` 时，须同时列出仍需保留的过敏项。`--allergies 花生,牛奶`、`--dislikes 香菜` 替换列表，`--add-dislike 虾` 追加，`--gout true` 开启痛风提醒。`profile reset` 不删除历史。旧版 profile/preferences.avoid 文件复制到外部 profile.json 可直接读取；升级前先备份旧文件，切勿覆盖已有档案。
