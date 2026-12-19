// ============================================================
// 斤斤有味 · 核心计算与数据引擎（纯函数 ESM，零 DOM 依赖）
// ============================================================

export const DEFAULT_PROFILE = {
  gender: 'male',
  age: 35,
  heightCm: 173,
  weightKg: 60,
  activity: 1.39,
  goal: 'maintain', // 'maintain' | 'cut' | 'bulk'
  goutAlert: false,
  proteinTargetOverride: null,
};

export const DEFAULT_BASELINE_CONFIG = {
  version: 1,
  note: '可配置初值（非定稿）。修改份量或营养基准不影响界面与计算逻辑；上线前请复核份量和营养依据。',
  rice: {
    defaultLevel: 'medium',
    unit: 'g',
    nutritionBasisAmount: 100,
    source: '估算（参考《中国食物成分表》蒸白米饭均值）',
    isEstimated: true,
    per100: { kcal: 116, protein: 2.6, carb: 25.9, fat: 0.3, sodium: 2 },
    levels: [
      { key: 'none', label: '不计入', amount: 0 },
      { key: 'small', label: '少量', amount: 150 },
      { key: 'medium', label: '适量', amount: 300 },
      { key: 'large', label: '较多', amount: 450 },
    ],
  },
  veggieOilSalt: {
    defaultEnabled: true,
    label: '蔬菜和油盐',
    components: [
      {
        key: 'vegetable',
        name: '家常蔬菜',
        amount: 400,
        unit: 'g',
        nutritionBasisAmount: 100,
        source: '复用本地日常食物基准（西兰花/深绿叶菜，估算）',
        isEstimated: true,
        per100: { energy_kj: 151, protein: 3.5, carb: 4.3, fat: 0.5, sodium: 25 },
      },
      {
        key: 'oil',
        name: '烹调油',
        amount: 25,
        unit: 'g',
        nutritionBasisAmount: 100,
        source: '估算（参考《中国食物成分表》植物烹调油）',
        isEstimated: true,
        per100: { kcal: 899, protein: 0, carb: 0, fat: 99.9, sodium: 0 },
      },
      {
        key: 'salt',
        name: '食盐',
        amount: 3,
        unit: 'g',
        nutritionBasisAmount: 100,
        source: '估算（精制食盐按含钠 393mg/g 折算，家常调味按 ±15% 波动区间计）',
        isEstimated: true,
        sodiumVarianceRatio: 0.15,
        per100: { kcal: 0, protein: 0, carb: 0, fat: 0, sodium: 39300 },
      },
    ],
  },
};

export const DEFAULT_BASELINE_STATE = {
  riceLevel: 'medium',
  veggieOilSalt: true,
};

export const CATEGORY_ORDER = ['正餐蛋白', '奶制品', '主食', '蔬果', '零食'];
export const PLATFORM_ORDER = ['全部', '日常食物', '山姆', '盒马', '小象超市'];
export const CHART_PLATFORM_ORDER = ['全部', '日常食物', '山姆', '盒马', '小象超市'];

export const STALE_PRICE_DAYS = 30;

function roundTo50(val) {
  return Math.round(val / 50) * 50;
}

export function kjToKcal(kj) {
  return (Number(kj) || 0) / 4.184;
}

export function daysBetween(dateStr, nowDate = new Date()) {
  if (!dateStr) return 0;
  const captured = new Date(dateStr);
  if (Number.isNaN(captured.getTime())) return 0;
  const now = nowDate instanceof Date ? nowDate : new Date(nowDate);
  return Math.floor((now.getTime() - captured.getTime()) / (1000 * 60 * 60 * 24));
}

export function computeTargets(profile = DEFAULT_PROFILE) {
  const p = { ...DEFAULT_PROFILE, ...profile };
  const genderOffset = p.gender === 'female' ? -161 : 5;
  const bmr = Math.round(10 * p.weightKg + 6.25 * p.heightCm - 5 * p.age + genderOffset);
  const tdee = Math.round(bmr * p.activity);

  let kcalTarget = tdee;
  let kcalMin = roundTo50(tdee * 0.93);
  let kcalMax = roundTo50(tdee * 1.07);
  let proteinCoef = 1.33;

  if (p.goal === 'cut') {
    kcalTarget = Math.max(bmr + 80, tdee - 350);
    kcalMin = Math.max(Math.ceil(bmr / 50) * 50, roundTo50(kcalTarget - 120));
    kcalMax = Math.max(kcalMin + 150, roundTo50(kcalTarget + 120));
    proteinCoef = 1.5;
  } else if (p.goal === 'bulk') {
    kcalTarget = tdee + 250;
    kcalMin = roundTo50(kcalTarget - 120);
    kcalMax = roundTo50(kcalTarget + 150);
    proteinCoef = 1.6;
  }

  const rawOverride = p.proteinTargetOverride;
  const hasProteinOverride =
    rawOverride !== null &&
    rawOverride !== undefined &&
    rawOverride !== '' &&
    Number.isFinite(Number(rawOverride)) &&
    Number(rawOverride) > 0;

  const proteinTarget = hasProteinOverride
    ? Math.round(Number(rawOverride))
    : Math.round(p.weightKg * proteinCoef);
  const proteinMin = Math.round(proteinTarget * 0.9);
  const proteinMax = Math.round(proteinTarget * 1.31);
  const fatCap = Math.round((kcalTarget * 0.28) / 9);
  const carbMin = Math.round((kcalTarget * 0.45) / 4);
  const carbMax = Math.round((kcalTarget * 0.58) / 4);

  return {
    bmr,
    tdee,
    kcalTarget,
    kcalMin,
    kcalMax,
    kcalHardOver: kcalMax + 150,
    proteinTarget,
    proteinMin,
    proteinMax,
    isProteinOverride: hasProteinOverride,
    fatCap,
    carbMin,
    carbMax,
    sodiumGuideCap: 2000,
    goal: p.goal,
    goutAlert: !!p.goutAlert,
  };
}

function calcBaselineItemNutrition(item) {
  const basis = item.nutritionBasisAmount || 100;
  const ratio = (item.amount || 0) / basis;
  const p = item.per100 || {};
  const kcalPerBasis = p.kcal !== undefined ? p.kcal : kjToKcal(p.energy_kj || 0);
  const kcal = kcalPerBasis * ratio;
  const protein = (p.protein || 0) * ratio;
  const carb = (p.carb || 0) * ratio;
  const fat = (p.fat || 0) * ratio;
  const sodium = (p.sodium || 0) * ratio;
  const variance = item.sodiumVarianceRatio || 0;
  const sodiumMin = sodium * (1 - variance);
  const sodiumMax = sodium * (1 + variance);
  return { kcal, protein, carb, fat, sodium, sodiumMin, sodiumMax };
}

export function computeBaseline(baselineState = DEFAULT_BASELINE_STATE, baselineConfig = DEFAULT_BASELINE_CONFIG) {
  const cfg = baselineConfig || DEFAULT_BASELINE_CONFIG;
  const riceCfg = cfg.rice;
  const vegCfg = cfg.veggieOilSalt;

  const riceLevelKey = baselineState?.riceLevel ?? riceCfg.defaultLevel;
  const riceLevelObj =
    riceCfg.levels.find((l) => l.key === riceLevelKey) ||
    riceCfg.levels.find((l) => l.key === riceCfg.defaultLevel) ||
    riceCfg.levels[0];

  const riceAmount = riceLevelObj ? riceLevelObj.amount : 0;
  const riceEnabled = riceAmount > 0;
  const riceNutrition = riceEnabled
    ? calcBaselineItemNutrition({
        amount: riceAmount,
        nutritionBasisAmount: riceCfg.nutritionBasisAmount,
        per100: riceCfg.per100,
      })
    : { kcal: 0, protein: 0, carb: 0, fat: 0, sodium: 0, sodiumMin: 0, sodiumMax: 0 };

  const veggieOilSaltEnabled =
    baselineState?.veggieOilSalt !== undefined
      ? !!baselineState.veggieOilSalt
      : !!vegCfg.defaultEnabled;

  const componentDetails = (vegCfg.components || []).map((comp) => {
    const nut = veggieOilSaltEnabled
      ? calcBaselineItemNutrition(comp)
      : { kcal: 0, protein: 0, carb: 0, fat: 0, sodium: 0, sodiumMin: 0, sodiumMax: 0 };
    return {
      key: comp.key,
      name: comp.name,
      amount: comp.amount,
      unit: comp.unit,
      source: comp.source,
      isEstimated: !!comp.isEstimated,
      nutrition: nut,
    };
  });

  const vegNutrition = componentDetails.reduce(
    (acc, c) => ({
      kcal: acc.kcal + c.nutrition.kcal,
      protein: acc.protein + c.nutrition.protein,
      carb: acc.carb + c.nutrition.carb,
      fat: acc.fat + c.nutrition.fat,
      sodium: acc.sodium + c.nutrition.sodium,
      sodiumMin: acc.sodiumMin + c.nutrition.sodiumMin,
      sodiumMax: acc.sodiumMax + c.nutrition.sodiumMax,
    }),
    { kcal: 0, protein: 0, carb: 0, fat: 0, sodium: 0, sodiumMin: 0, sodiumMax: 0 }
  );

  const effectiveKcal = riceNutrition.kcal + vegNutrition.kcal;
  const effectiveProtein = riceNutrition.protein + vegNutrition.protein;
  const effectiveCarb = riceNutrition.carb + vegNutrition.carb;
  const effectiveFat = riceNutrition.fat + vegNutrition.fat;
  const effectiveSodium = riceNutrition.sodium + vegNutrition.sodium;
  const effectiveSodiumRange = [
    riceNutrition.sodiumMin + vegNutrition.sodiumMin,
    riceNutrition.sodiumMax + vegNutrition.sodiumMax,
  ];

  const isEmpty = !riceEnabled && !veggieOilSaltEnabled;
  const isEstimated =
    (riceEnabled && !!riceCfg.isEstimated) ||
    (veggieOilSaltEnabled && componentDetails.some((c) => c.isEstimated));

  return {
    riceLevel: riceLevelObj.key,
    riceLabel: riceLevelObj.label,
    riceAmount,
    riceUnit: riceCfg.unit || 'g',
    riceSource: riceCfg.source,
    riceEnabled,
    riceNutrition,
    veggieOilSaltEnabled,
    veggieOilSaltComponents: componentDetails,
    veggieOilSaltNutrition: vegNutrition,
    effectiveKcal,
    effectiveProtein,
    effectiveCarb,
    effectiveFat,
    effectiveSodium,
    effectiveSodiumRange,
    isEstimated,
    isEmpty,
    note: cfg.note || '',
  };
}

export function cleanDisplayTitle(rawName, platform = '') {
  let name = String(rawName || '').trim();
  // Preserve MSC certification if present in brackets, drop promo/season brackets
  name = name.replace(/^【MSC认证】\s*/i, 'MSC认证 ');
  name = name.replace(/^【[^】]+】\s*/g, '');

  if (platform === '盒马') {
    name = name.replace(/^盒马\s+/, '');
  } else if (platform === '小象超市') {
    name = name.replace(/^小象(?![大厨])/, '');
  }

  name = name.replace(/\s+/g, ' ').trim();
  return name || String(rawName || '').trim();
}

export function resolveAddedSugarState(item) {
  const r = item.raw;
  const e = item.enriched;
  if (e.has_added_sugar === true) return 'yes';
  if (e.has_added_sugar === 'unknown' || r.ingredients_raw === null) {
    if (e.category === '奶制品' && r.sugar_g !== null && r.sugar_g > 6) {
      return 'suspect';
    }
    return 'unknown';
  }
  return 'no';
}

function classifyReviewImpact(needsReview, reasons = []) {
  if (!needsReview) {
    return { blocksEfficiency: false, blocksCost: false };
  }
  if (!Array.isArray(reasons) || reasons.length === 0) {
    return { blocksEfficiency: true, blocksCost: true };
  }

  let blocksEfficiency = false;
  let blocksCost = false;

  for (const rawReason of reasons) {
    const r = String(rawReason || '');
    const isSugarOrIngredientsOnly = r.includes('配料表') && (r.includes('添加糖') || r.includes('钠未显示'));
    const isSodiumOnly = r.includes('sodium_mg') || r.includes('标钠') || r.includes('钠未显示');
    const isEdibleYieldOnly = r.includes('食部系数') || r.includes('是否带骨');
    const isMacroSuspect = r.includes('碳水标示') || r.includes('核对原包装') || r.includes('蛋白') || r.includes('能量');

    if (isMacroSuspect) {
      blocksEfficiency = true;
      blocksCost = true;
    } else if (isEdibleYieldOnly) {
      blocksCost = true;
    } else if (isSugarOrIngredientsOnly || isSodiumOnly) {
      // Does not invalidate protein/kcal or package protein/price
    } else {
      // Unknown reason: conservatively exclude from charts
      blocksEfficiency = true;
      blocksCost = true;
    }
  }

  return { blocksEfficiency, blocksCost };
}

function buildWeightSteps(packageNetAmount, defaultAmount, step) {
  const set = new Set();
  const safeStep = Math.max(1, step || 50);
  if (packageNetAmount != null && packageNetAmount > 0) {
    for (let v = safeStep; v < packageNetAmount; v += safeStep) {
      set.add(v);
    }
    if (defaultAmount > 0 && defaultAmount <= packageNetAmount) {
      set.add(defaultAmount);
    }
    set.add(packageNetAmount);
  } else if (defaultAmount > 0) {
    set.add(defaultAmount);
  }
  return Array.from(set).sort((a, b) => a - b);
}

function buildPortionModel(item, portionConfig) {
  const r = item.raw;
  const e = item.enriched;
  const source = item.meta?.source || 'platform';
  const unit = r.package_net_unit || 'g';
  const netAmount = r.package_net_amount;
  const defaultServingAmount = e.default_serving_amount || 100;
  const catSteps = portionConfig?.categorySteps || {
    正餐蛋白: 50,
    奶制品: 50,
    主食: 50,
    蔬果: 50,
    零食: 30,
  };

  if (source === 'platform') {
    const cfg = portionConfig?.platform?.[item.id];
    if (cfg && cfg.mode === 'count') {
      const steps = [];
      for (let i = 1; i <= cfg.packageCount; i += 1) steps.push(i);
      return {
        mode: 'count',
        unit,
        unitLabel: cfg.unitLabel,
        packageUnit: cfg.packageUnit || '包',
        packageCount: cfg.packageCount,
        pieceAmount: cfg.pieceAmount,
        pieceWeightExact: cfg.pieceWeightExact !== false,
        defaultAmount: 1,
        maxAmount: cfg.packageCount,
        step: 1,
        steps,
      };
    }

    const step = cfg?.step || catSteps[e.category] || 50;
    const steps = buildWeightSteps(netAmount, defaultServingAmount, step);
    return {
      mode: 'weight',
      unit,
      unitLabel: unit,
      packageUnit: cfg?.packageUnit || '包',
      packageCount: null,
      pieceAmount: null,
      pieceWeightExact: true,
      defaultAmount: defaultServingAmount,
      maxAmount: netAmount,
      step,
      steps,
    };
  }

  // Generic / everyday foods: no artificial package cap
  const gCfg = portionConfig?.generic?.[item.id];
  if (gCfg && gCfg.mode === 'count') {
    return {
      mode: 'count',
      unit,
      unitLabel: gCfg.unitLabel,
      packageUnit: null,
      packageCount: null,
      pieceAmount: gCfg.pieceAmount,
      pieceWeightExact: false,
      defaultAmount: gCfg.defaultCount || 1,
      maxAmount: null,
      step: 1,
      steps: null,
    };
  }

  const step = gCfg?.step || catSteps[e.category] || 50;
  return {
    mode: 'weight',
    unit,
    unitLabel: unit,
    packageUnit: null,
    packageCount: null,
    pieceAmount: null,
    pieceWeightExact: true,
    defaultAmount: defaultServingAmount,
    maxAmount: null,
    step,
    steps: null,
  };
}

function buildPackageSummary(item, portion) {
  const r = item.raw;
  const source = item.meta?.source || 'platform';
  if (source !== 'platform') {
    return null;
  }

  const netStr = `${r.package_net_amount}${r.package_net_unit}`;
  let composition = netStr;
  if (portion.mode === 'count' && portion.packageCount) {
    const pieceStr = portion.pieceWeightExact
      ? `${portion.pieceAmount}${portion.unit}`
      : `约${portion.pieceAmount}${portion.unit}`;
    composition = `${netStr}（${pieceStr} × ${portion.packageCount}${portion.unitLabel}）`;
  } else if (r.package_spec_raw && r.package_spec_raw.includes('约')) {
    const m = r.package_spec_raw.match(/[（(]([^）)]+)[）)]|；(.+)$/);
    const extra = m ? (m[1] || m[2] || '').trim() : '';
    if (extra) composition = `${netStr}（${extra}）`;
  }

  let priceTag = '';
  if (r.price_type === 'promo') {
    priceTag = r.membership_required ? '会员促销价' : '促销价';
  } else if (r.membership_required || r.price_type === 'member') {
    priceTag = '会员价';
  }

  return {
    packagePrice: r.price_cny,
    regularPackagePrice: r.regular_price_cny,
    packageUnit: portion.packageUnit || '包',
    netStr,
    composition,
    priceTag,
  };
}

function resolvePurchaseMode(source, net, price, portion) {
  const missingCount = source === 'platform' && portion?.mode === 'count' && !(portion.packageCount > 0);
  if (missingCount || !(net > 0) || !Number.isFinite(price) || price < 0 || source === 'custom') {
    return 'custom_or_incomplete';
  }
  return source === 'generic' ? 'bulk' : 'packaged';
}

export function normalizeProduct(item, options = {}) {
  const nowDate = options.nowDate || new Date('2026-12-11');
  const portionConfig = options.portionConfig || null;
  const r = item.raw;
  const e = item.enriched;
  const m = item.meta || {};
  const source = m.source || 'platform';

  const nutritionBasis = e.nutrition_basis || (e.edible_yield < 0.9 ? 'edible' : 'as_sold');
  const edibleYield = e.edible_yield ?? 1.0;
  const nutritionFactor = nutritionBasis === 'edible' ? edibleYield : 1.0;

  const portion = buildPortionModel(item, portionConfig);
  const pkg = buildPackageSummary(item, portion);

  const kcalPerBasis = r.energy_kj != null && r.energy_kj > 0 ? kjToKcal(r.energy_kj) : null;
  const proteinPerBasis = r.protein_g != null ? r.protein_g : null;
  const fatPerBasis = r.fat_g != null ? r.fat_g : null;
  const carbPerBasis = r.carb_g != null ? r.carb_g : null;
  const sodiumPerBasis = r.sodium_mg != null ? r.sodium_mg : null;

  // Chart metrics (unit-invariant: independent of chosen serving quantity)
  const proteinPer100Kcal =
    proteinPerBasis != null && proteinPerBasis > 0 && kcalPerBasis != null && kcalPerBasis > 0
      ? proteinPerBasis * (100 / kcalPerBasis)
      : null;
  const fatPer100Kcal =
    fatPerBasis != null && kcalPerBasis != null && kcalPerBasis > 0
      ? fatPerBasis * (100 / kcalPerBasis)
      : null;
  const sodiumPer100Kcal =
    sodiumPerBasis != null && kcalPerBasis != null && kcalPerBasis > 0
      ? sodiumPerBasis * (100 / kcalPerBasis)
      : null;

  const packageEdibleProtein =
    proteinPerBasis != null && proteinPerBasis > 0 && r.package_net_amount > 0 && r.basis_amount > 0
      ? ((r.package_net_amount * nutritionFactor) / r.basis_amount) * proteinPerBasis
      : null;

  // Cost chart requires regular_price_cny (or member regular price), promo-only excluded
  const hasRegularPrice =
    r.regular_price_cny != null && r.regular_price_cny > 0;

  const regularCostPer10gProtein =
    hasRegularPrice && packageEdibleProtein != null && packageEdibleProtein > 0
      ? (r.regular_price_cny * 10) / packageEdibleProtein
      : null;

  const kcalPer10gProtein =
    proteinPerBasis != null && proteinPerBasis > 0 && kcalPerBasis != null && kcalPerBasis > 0
      ? kcalPerBasis * (10 / proteinPerBasis)
      : null;

  const sodiumPer10gProtein =
    proteinPerBasis != null && proteinPerBasis > 0 && sodiumPerBasis != null
      ? sodiumPerBasis * (10 / proteinPerBasis)
      : null;

  const basisScale = r.basis_amount > 0 ? 100 / r.basis_amount : 1;
  const kcalPer100 = kcalPerBasis != null ? kcalPerBasis * basisScale : null;
  const sodiumPer100 = sodiumPerBasis != null ? sodiumPerBasis * basisScale : null;

  const reviewImpact = classifyReviewImpact(!!m.needs_review, m.review_reasons);

  const isChartSource = source === 'platform' || source === 'generic';

  const eligibleEfficiency =
    isChartSource &&
    !reviewImpact.blocksEfficiency &&
    proteinPer100Kcal != null &&
    proteinPer100Kcal > 0;

  const eligibleCost =
    isChartSource &&
    !reviewImpact.blocksCost &&
    regularCostPer10gProtein != null &&
    regularCostPer10gProtein > 0;

  const addedSugarState = resolveAddedSugarState(item);
  const processingLevel = e.processing_level ?? 2;
  const rawRiskTags = e.risk_tags || [];
  const displayRiskTags = [];
  if (processingLevel >= 3) displayRiskTags.push('深加工');
  if (sodiumPer100 != null && sodiumPer100 >= 400) displayRiskTags.push('偏咸');
  if (kcalPer100 != null && kcalPer100 >= 400) displayRiskTags.push('高热量密度');
  if (addedSugarState === 'yes') displayRiskTags.push('含添加糖');
  else if (addedSugarState === 'suspect') displayRiskTags.push('疑似含糖');
  for (const tag of rawRiskTags) {
    if (tag === '高嘌呤') continue;
    const shortTag = tag.replace(/\(.*?\)/g, '');
    if (!displayRiskTags.includes(shortTag)) displayRiskTags.push(shortTag);
  }
  const isLowProcessingLowSalt =
    processingLevel < 3 && (sodiumPer100 === null || sodiumPer100 < 400);

  const ageDays = daysBetween(m.captured_at, nowDate);
  const isPriceStale = source === 'platform' && ageDays > STALE_PRICE_DAYS;

  return {
    id: item.id,
    source, // 'platform' | 'generic' | 'custom'
    purchaseMode: resolvePurchaseMode(source, r.package_net_amount, r.price_cny, portion),
    name: cleanDisplayTitle(r.product_name, r.platform),
    rawName: r.product_name,
    platform: source === 'platform' ? r.platform : '日常食物',
    category: e.category,
    nutritionBasis,
    edibleYield,
    nutritionFactor,
    basisAmount: r.basis_amount,
    basisUnit: r.basis_unit || 'g',
    packageNetAmount: r.package_net_amount,
    packageNetUnit: r.package_net_unit || 'g',
    priceCny: r.price_cny,
    regularPriceCny: r.regular_price_cny,
    priceType: r.price_type || 'regular',
    membershipRequired: !!r.membership_required,
    promoNote: r.promo_note || '',
    capturedAt: m.captured_at || null,
    isPriceStale,
    needsReview: !!m.needs_review,
    reviewReasons: m.review_reasons || [],
    addedSugarState,
    processingLevel,
    prepEffort: e.prep_effort || (source === 'platform' ? 'cook' : 'quick'),
    isHighPurine: rawRiskTags.includes('高嘌呤'),
    riskTags: rawRiskTags,
    displayRiskTags,
    isLowProcessingLowSalt,
    per100: {
      kcal: kcalPer100,
      sodium: sodiumPer100,
    },
    raw: r,
    portion,
    pkg,
    perBasis: {
      kcal: kcalPerBasis,
      protein: proteinPerBasis,
      carb: carbPerBasis,
      fat: fatPerBasis,
      sodium: sodiumPerBasis,
    },
    chart: {
      eligibleEfficiency,
      eligibleCost,
      proteinPer100Kcal,
      fatPer100Kcal,
      sodiumPer100Kcal,
      regularCostPer10gProtein,
      kcalPer10gProtein,
      sodiumPer10gProtein,
      isMemberPrice: !!r.membership_required || r.price_type === 'member',
    },
  };
}

export function normalizeCustomFood(cf) {
  const unitLabel = cf.unit || '份';
  return {
    id: cf.id,
    source: 'custom',
    purchaseMode: 'custom_or_incomplete',
    name: String(cf.name || '').trim(),
    rawName: String(cf.name || '').trim(),
    platform: '日常食物',
    category: cf.category || '正餐蛋白',
    nutritionBasis: 'as_sold',
    edibleYield: 1,
    nutritionFactor: 1,
    basisAmount: 1,
    basisUnit: unitLabel,
    packageNetAmount: 1,
    packageNetUnit: unitLabel,
    priceCny: cf.price !== null && cf.price !== undefined && cf.price !== '' ? Number(cf.price) : null,
    regularPriceCny: cf.price !== null && cf.price !== undefined && cf.price !== '' ? Number(cf.price) : null,
    priceType: 'regular',
    membershipRequired: false,
    promoNote: '自定义食物',
    capturedAt: null,
    isPriceStale: false,
    needsReview: false,
    reviewReasons: [],
    addedSugarState: 'unknown',
    processingLevel: 1,
    isHighPurine: false,
    riskTags: [],
    displayRiskTags: [],
    isLowProcessingLowSalt: true,
    per100: {
      kcal: null,
      sodium: null,
    },
    raw: null,
    portion: {
      mode: 'count',
      unit: unitLabel,
      unitLabel,
      packageUnit: null,
      packageCount: null,
      pieceAmount: null,
      pieceWeightExact: true,
      defaultAmount: 1,
      maxAmount: null,
      step: 1,
      steps: null,
    },
    pkg: null,
    perBasis: {
      kcal: cf.kcal !== null && cf.kcal !== undefined && cf.kcal !== '' ? Number(cf.kcal) : null,
      protein: cf.protein !== null && cf.protein !== undefined && cf.protein !== '' ? Number(cf.protein) : null,
      carb: cf.carb !== null && cf.carb !== undefined && cf.carb !== '' ? Number(cf.carb) : null,
      fat: cf.fat !== null && cf.fat !== undefined && cf.fat !== '' ? Number(cf.fat) : null,
      sodium: cf.sodium !== null && cf.sodium !== undefined && cf.sodium !== '' ? Number(cf.sodium) : null,
    },
    chart: {
      eligibleEfficiency: false,
      eligibleCost: false,
      proteinPer100Kcal: null,
      fatPer100Kcal: null,
      sodiumPer100Kcal: null,
      regularCostPer10gProtein: null,
      kcalPer10gProtein: null,
      sodiumPer10gProtein: null,
      isMemberPrice: false,
    },
  };
}

export function getRawAmountForQty(food, qty) {
  if (!qty || qty <= 0) return 0;
  if (food.source === 'custom') return qty;
  if (food.portion.mode === 'count') {
    return qty * (food.portion.pieceAmount || 0);
  }
  return qty;
}

export function formatPortionQty(food, qty) {
  const p = food.portion;
  if (food.source === 'custom') {
    return {
      short: `${qty}${p.unitLabel}`,
      full: `${qty}${p.unitLabel}`,
      weightText: '',
    };
  }
  if (p.mode === 'count') {
    const rawAmt = qty * p.pieceAmount;
    const prefix = p.pieceWeightExact ? '' : '约';
    const weightText = `${prefix}${rawAmt}${p.unit}`;
    return {
      short: `${qty}${p.unitLabel}`,
      full: `${qty}${p.unitLabel}（${weightText}）`,
      weightText,
    };
  }
  const isWhole = p.maxAmount != null && qty === p.maxAmount && food.source === 'platform';
  return {
    short: `${qty}${p.unit}`,
    full: isWhole ? `${qty}${p.unit}（整${p.packageUnit || '包'}）` : `${qty}${p.unit}`,
    weightText: `${qty}${p.unit}`,
  };
}

export function isValidQty(food, qty) {
  if (typeof qty !== 'number' || !Number.isFinite(qty) || qty <= 0) return false;
  const p = food.portion;
  if (p.mode === 'count') {
    if (!Number.isInteger(qty)) return false;
    if (p.maxAmount != null && qty > p.maxAmount) return false;
    return true;
  }
  if (p.maxAmount != null && qty > p.maxAmount) return false;
  return true;
}

export function getNextStepQty(food, currentQty, delta) {
  const p = food.portion;
  if (!currentQty || currentQty <= 0) {
    return delta > 0 ? p.defaultAmount : 0;
  }

  if (p.steps && p.steps.length > 0) {
    const idx = p.steps.indexOf(currentQty);
    if (idx !== -1) {
      const nextIdx = idx + delta;
      if (nextIdx < 0) return 0;
      if (nextIdx >= p.steps.length) return p.steps[p.steps.length - 1];
      return p.steps[nextIdx];
    }
    // Fallback if currentQty is custom/between steps
    if (delta > 0) {
      const higher = p.steps.find((s) => s > currentQty);
      return higher !== undefined ? higher : p.steps[p.steps.length - 1];
    }
    const lower = [...p.steps].reverse().find((s) => s < currentQty);
    return lower !== undefined ? lower : 0;
  }

  const next = currentQty + delta * (p.step || 1);
  if (next <= 0) return 0;
  if (p.maxAmount != null && next > p.maxAmount) return p.maxAmount;
  return next;
}

export function canIncrementQty(food, currentQty) {
  const p = food.portion;
  if (!currentQty || currentQty <= 0) return true;
  if (p.maxAmount != null && currentQty >= p.maxAmount) return false;
  return true;
}

export function calcFoodServing(food, qty) {
  const rawAmount = getRawAmountForQty(food, qty);
  const ratio =
    food.source === 'custom'
      ? qty
      : (rawAmount * food.nutritionFactor) / (food.basisAmount || 100);

  const pb = food.perBasis;
  const kcal = pb.kcal !== null ? pb.kcal * ratio : null;
  const protein = pb.protein !== null ? pb.protein * ratio : null;
  const carb = pb.carb !== null ? pb.carb * ratio : null;
  const fat = pb.fat !== null ? pb.fat * ratio : null;
  const sodium = pb.sodium !== null ? pb.sodium * ratio : null;

  let cost = null;
  if (food.priceCny !== null && food.priceCny !== undefined) {
    if (food.source === 'custom') {
      cost = food.priceCny * qty;
    } else if (food.packageNetAmount > 0) {
      cost = food.priceCny * (rawAmount / food.packageNetAmount);
    }
  }

  return {
    qty,
    rawAmount,
    kcal,
    protein,
    carb,
    fat,
    sodium,
    cost,
    label: formatPortionQty(food, qty),
  };
}

// Quantities stay in selection units (pieces, g or ml); only serving cost uses raw weight.
export function computeShoppingList({ days = [], foods = [], portionConfig } = {}) {
  const quantities = new Map();
  for (const day of days) {
    for (const [id, qty] of Object.entries(day.state?.selections ?? day.selections ?? {})) {
      if (Number.isFinite(qty) && qty > 0) quantities.set(id, (quantities.get(id) || 0) + qty);
    }
  }
  const byId = new Map(foods.map(food => [food.id, food]));
  const channels = new Map();
  const manual = '需自行采买';
  let eat = 0, checkout = 0, unpricedCount = 0;
  const money = n => Math.round((n + Number.EPSILON) * 100) / 100;
  for (const [id, totalNeeded] of quantities) {
    const entry = byId.get(id);
    const food = entry?.raw && !entry.portion ? normalizeProduct(entry, { portionConfig }) : entry;
    const mode = food ? resolvePurchaseMode(food.source, food.packageNetAmount, food.priceCny, food.portion) : 'custom_or_incomplete';
    const packaged = mode === 'packaged';
    const channel = packaged ? food.platform : mode === 'bulk' ? '日常食物' : manual;
    const portion = food?.portion;
    const packSize = packaged ? (portion.packageCount || food.packageNetAmount) : null;
    const buyPacks = packaged ? Math.ceil(totalNeeded / packSize) : null;
    const buyAmount = packaged ? buyPacks * packSize : totalNeeded;
    // A custom price is per serving. Without a net amount a package price cannot be prorated.
    const priced = food && (mode !== 'custom_or_incomplete' ||
      (food.source === 'custom' && Number.isFinite(food.priceCny) && food.priceCny >= 0));
    const eatCost = priced ? calcFoodServing(food, totalNeeded).cost : null;
    const checkoutCost = packaged ? buyPacks * food.priceCny : eatCost;
    if (eatCost == null) unpricedCount++;
    else {
      eat += eatCost;
      checkout += checkoutCost;
    }
    if (!channels.has(channel)) channels.set(channel, []);
    channels.get(channel).push({
      id, name: food?.name || `已移除食物（${id}）`, purchaseMode: mode,
      unit: portion?.unitLabel || '份', packageUnit: portion?.packageUnit || null,
      totalNeeded, buyPacks, buyAmount, remainderAmount: buyAmount - totalNeeded,
      eatCost: eatCost == null ? null : money(eatCost),
      checkoutCost: checkoutCost == null ? null : money(checkoutCost),
    });
  }
  const order = ['山姆', '盒马', '小象超市', '日常食物'];
  const extra = [...channels.keys()].filter(c => c !== manual && !order.includes(c)).sort();
  const groups = [...order, ...extra, manual].filter(c => channels.has(c)).map(channel => ({
    channel, items: channels.get(channel).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id)),
  }));
  return {
    groups, unpricedOrCustomItems: channels.get(manual) || [],
    totals: { totalEatCost: money(eat), totalCheckoutCost: money(checkout),
      hasUnpricedItems: unpricedCount > 0, unpricedCount, dayCount: days.length },
  };
}

export function computeTotals({
  foods,
  selections = {},
  baselineState = DEFAULT_BASELINE_STATE,
  baselineConfig = DEFAULT_BASELINE_CONFIG,
  targets = computeTargets(DEFAULT_PROFILE),
}) {
  const base = computeBaseline(baselineState, baselineConfig);

  let selKcal = 0;
  let selProtein = 0;
  let selCarb = 0;
  let selFat = 0;
  let selSodium = 0;
  let selCost = 0;

  const missing = {
    kcal: false,
    protein: false,
    carb: false,
    fat: false,
    sodium: false,
    cost: false,
  };

  let hasHighPurineSelected = false;
  let hasStapleSelected = false;
  const selectedItems = [];

  for (const food of foods) {
    const qty = selections[food.id];
    if (!isValidQty(food, qty)) continue;

    const serving = calcFoodServing(food, qty);
    if (serving.kcal === null) missing.kcal = true;
    else selKcal += serving.kcal;

    if (serving.protein === null) missing.protein = true;
    else selProtein += serving.protein;

    if (serving.carb === null) missing.carb = true;
    else selCarb += serving.carb;

    if (serving.fat === null) missing.fat = true;
    else selFat += serving.fat;

    if (serving.sodium === null) missing.sodium = true;
    else selSodium += serving.sodium;

    if (serving.cost === null) missing.cost = true;
    else selCost += serving.cost;

    if (food.isHighPurine) hasHighPurineSelected = true;
    if (food.category === '主食') hasStapleSelected = true;

    selectedItems.push({ food, qty, serving });
  }

  const totalKcal = base.effectiveKcal + selKcal;
  const totalProtein = base.effectiveProtein + selProtein;
  const totalCarb = base.effectiveCarb + selCarb;
  const totalFat = base.effectiveFat + selFat;
  const totalSodium = base.effectiveSodium + selSodium;
  const totalSodiumRange = [
    base.effectiveSodiumRange[0] + selSodium,
    base.effectiveSodiumRange[1] + selSodium,
  ];

  // Over-limit evaluations (strict: no extra grace margin; sodium uses lower bound for highlight)
  const fatExceeded = totalFat > targets.fatCap;
  const fatOver = fatExceeded ? totalFat - targets.fatCap : 0;

  const carbExceeded = totalCarb > targets.carbMax;
  const carbOver = carbExceeded ? totalCarb - targets.carbMax : 0;

  const sodiumExceeded = totalSodiumRange[0] > targets.sodiumGuideCap;
  const sodiumOver = sodiumExceeded ? totalSodiumRange[0] - targets.sodiumGuideCap : 0;
  const sodiumMaybeHigh = !sodiumExceeded && totalSodiumRange[1] > targets.sodiumGuideCap;

  const alerts = [];
  if (fatExceeded) {
    alerts.push({ key: 'fat', tone: 'warn', text: `脂肪超出 ${Math.round(fatOver)}g` });
  }
  if (carbExceeded) {
    alerts.push({ key: 'carb', tone: 'warn', text: `碳水超出 ${Math.round(carbOver)}g` });
  }
  if (sodiumExceeded) {
    alerts.push({ key: 'sodium', tone: 'warn', text: `钠超出 ${Math.round(sodiumOver)}mg` });
  }
  if (missing.sodium) {
    alerts.push({ key: 'missing-sodium', tone: 'muted', text: '钠数据不全' });
  }
  if (missing.fat) {
    alerts.push({ key: 'missing-fat', tone: 'muted', text: '脂肪数据不全' });
  }
  if (missing.carb) {
    alerts.push({ key: 'missing-carb', tone: 'muted', text: '碳水数据不全' });
  }
  if (targets.goutAlert && hasHighPurineSelected) {
    alerts.push({ key: 'purine', tone: 'warn', text: '含高嘌呤' });
  }

  return {
    base,
    selKcal,
    selProtein,
    selCarb,
    selFat,
    selSodium,
    selCost,
    totalKcal,
    totalProtein,
    totalCarb,
    totalFat,
    totalSodium,
    totalSodiumRange,
    missing,
    selectedCount: selectedItems.length,
    selectedItems,
    hasHighPurineSelected,
    hasStapleSelected,
    limits: {
      fatExceeded,
      fatOver,
      carbExceeded,
      carbOver,
      sodiumExceeded,
      sodiumOver,
      sodiumMaybeHigh,
    },
    alerts,
  };
}

export function buildChartData(
  foods,
  chartType,
  { platform = '全部', category = '全部', searchQuery = '', lowProcessingLowSalt = false } = {}
) {
  const q = String(searchQuery || '').trim().toLowerCase();
  const indexed = foods
    .map((food, index) => ({ food, index }))
    .filter(({ food }) => {
      if (chartType === 'efficiency' && !food.chart.eligibleEfficiency) return false;
      if (chartType === 'cost' && !food.chart.eligibleCost) return false;
      if (lowProcessingLowSalt && !food.isLowProcessingLowSalt) return false;
      if (platform !== '全部' && food.platform !== platform) return false;
      if (category !== '全部' && food.category !== category) return false;
      if (q) {
        const hay = `${food.name} ${food.rawName} ${food.platform} ${food.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

  indexed.sort((a, b) => {
    const valA =
      chartType === 'efficiency'
        ? a.food.chart.proteinPer100Kcal
        : a.food.chart.regularCostPer10gProtein;
    const valB =
      chartType === 'efficiency'
        ? b.food.chart.proteinPer100Kcal
        : b.food.chart.regularCostPer10gProtein;
    const diff = chartType === 'efficiency' ? valB - valA : valA - valB;
    if (Math.abs(diff) > 1e-9) return diff;
    return a.index - b.index;
  });

  const rows = indexed.map(({ food }) => {
    const value =
      chartType === 'efficiency'
        ? food.chart.proteinPer100Kcal
        : food.chart.regularCostPer10gProtein;
    return {
      food,
      value,
    };
  });

  const maxVal = rows.reduce((m, r) => Math.max(m, r.value || 0), 0);
  return { rows, maxVal };
}

export function sanitizeSelections(foods, rawSelections = {}) {
  const byId = new Map(foods.map((f) => [f.id, f]));
  const clean = {};
  if (!rawSelections || typeof rawSelections !== 'object') return clean;
  for (const [id, qty] of Object.entries(rawSelections)) {
    const food = byId.get(id);
    if (!food) continue;
    if (isValidQty(food, qty)) {
      clean[id] = qty;
    }
  }
  return clean;
}
