#!/usr/bin/env node
// ============================================================
// 斤斤有味 · Agent Skill 统一命令行入口（纯本地、零外部依赖）
// 子命令：env | profile | catalog | validate | shopping-list | build-html | render-card
// ============================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  computeShoppingList,
  DEFAULT_BASELINE_STATE,
  computeTargets,
  normalizeProduct,
  normalizeCustomFood,
  calcFoodServing,
  isValidQty,
  computeTotals,
} from './engine.js';
import { MAX_DAYS } from './workspace.js';
import { basicsOf, loadUserProfile, saveUserProfile, defaultProfilePath as DEFAULT_PROFILE_PATH, dataHome, writePrivate } from './storage-fs.js';
import { deliver } from './deliver.mjs';
import { renderPlateCardHtml } from './render-card.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..');
const dataDir = path.join(skillRoot, 'data');


// ------------------------------------------------------------
// Data Loading & Classification Helpers
// ------------------------------------------------------------

export function loadSkillData() {
  const platformPath = path.join(dataDir, 'platform_foods.json');
  const genericPath = path.join(dataDir, 'generic_foods.json');
  const baselinePath = path.join(dataDir, 'baseline_config.json');
  const portionPath = path.join(dataDir, 'portion_config.json');

  const platformRaw = JSON.parse(fs.readFileSync(platformPath, 'utf8'));
  const genericRaw = JSON.parse(fs.readFileSync(genericPath, 'utf8'));
  const baselineConfig = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  const portionConfig = JSON.parse(fs.readFileSync(portionPath, 'utf8'));

  const nowDate = new Date();
  const foods = [
    ...platformRaw.map((item) => normalizeProduct(item, { nowDate, portionConfig })),
    ...genericRaw.map((item) => normalizeProduct(item, { nowDate, portionConfig })),
  ];

  return {
    platformRaw,
    genericRaw,
    baselineConfig,
    portionConfig,
    foods,
  };
}

export function classifyProteinGroup(food) {
  const id = String(food.id || '').toLowerCase();
  const name = String(food.name || '');
  const cat = food.category || '';

  if (cat === '零食') return '零食';
  if (cat === '主食') return '主食';
  if (cat === '蔬果') return '蔬果';
  if (id.includes('soymilk') || name.includes('豆浆')) return '豆';
  if (cat === '奶制品') return '奶';
  if (id.includes('egg') || name.includes('鸡蛋')) return '蛋';
  if (id.includes('tofu') || name.includes('豆腐') || name.includes('豆干')) return '豆';
  if (id.includes('shrimp') || name.includes('虾')) return '虾';
  if (
    id.includes('salmon') ||
    id.includes('cod') ||
    id.includes('pollock') ||
    id.includes('mackerel') ||
    id.includes('basa') ||
    id.includes('sea-bass') ||
    name.includes('鱼')
  ) {
    return '鱼';
  }
  if (id.includes('chicken') || name.includes('鸡')) return '禽';
  if (id.includes('beef') || name.includes('牛')) return '牛';
  if (id.includes('pork') || name.includes('猪')) return '猪';
  return '其他';
}

export function getLegalQtys(food) {
  const p = food.portion;
  if (Array.isArray(p.steps) && p.steps.length > 0) {
    return [...p.steps];
  }
  if (p.mode === 'count') {
    if (food.id === 'generic-egg' || food.id === 'generic-wholewheat-toast') {
      return [1, 2, 3, 4];
    }
    return [1, 2, 3];
  }
  // Generic weight foods
  const step = p.step || 50;
  if (food.id === 'generic-oats') {
    return [25, 50, 75, 100];
  }
  const steps = [];
  for (let v = step; v <= 300; v += step) {
    steps.push(v);
  }
  return steps;
}

export function isProteinReliable(food) {
  if (!food.needsReview) return true;
  const reasons = Array.isArray(food.reviewReasons) ? food.reviewReasons : [];
  if (reasons.length === 0) return false;
  for (const rawReason of reasons) {
    const r = String(rawReason || '');
    const affectsProtein =
      r.includes('蛋白') ||
      r.includes('能量') ||
      r.includes('碳水标示') ||
      r.includes('核对原包装') ||
      r.includes('食部系数') ||
      r.includes('是否带骨');
    if (affectsProtein) return false;
  }
  return true;
}

function isStrictValidQty(food, qty) {
  if (!isValidQty(food, qty)) return false;
  if (food.source === 'platform' && Array.isArray(food.portion.steps) && food.portion.steps.length > 0) {
    return food.portion.steps.includes(qty);
  }
  return true;
}

// ------------------------------------------------------------
// Input Parsing Helpers
// ------------------------------------------------------------

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx !== -1) {
        const key = arg.slice(2, eqIdx);
        flags[key] = arg.slice(eqIdx + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function readJsonInput(input) {
  if (!input || typeof input !== 'string') {
    throw new Error('缺少 JSON 参数或文件路径');
  }
  let text = input.trim();
  if (text.startsWith('@')) {
    text = fs.readFileSync(path.resolve(text.slice(1)), 'utf8').trim();
  } else if (!text.startsWith('{') && !text.startsWith('[') && !text.includes('```') && fs.existsSync(path.resolve(text))) {
    text = fs.readFileSync(path.resolve(text), 'utf8').trim();
  }

  // Allow pasting the full "复制给 AI" markdown block directly
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
  }

  return JSON.parse(text);
}

function parseListFlag(val) {
  if (!val || typeof val !== 'string') return [];
  return val
    .split(/[,，、\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseBoolFlag(val) {
  if (val === true || val === 'true' || val === '1' || val === 'yes') return true;
  if (val === false || val === 'false' || val === '0' || val === 'no') return false;
  return undefined;
}

function round1(n) {
  return n === null || n === undefined ? null : Math.round(n * 10) / 10;
}

function round2(n) {
  return n === null || n === undefined ? null : Math.round(n * 100) / 100;
}

// ------------------------------------------------------------
// Profile: keep legacy aliases in CLI responses only.
// ------------------------------------------------------------

function cmdProfile(subArgs, flags) {
  const action = subArgs[0] || 'get';
  const profilePath = flags['profile-file'] ? path.resolve(flags['profile-file']) : DEFAULT_PROFILE_PATH;

  const response = data => ({ ok: true, ...data, targets: computeTargets(data.basics),
    ...((action === 'show' || flags.avoid !== undefined) && { profile: data.basics, preferences: { ...data.preferences, avoid: data.restrictions.dislikes } }),
  });
  if (action === 'show' || action === 'get') return response(loadUserProfile(profilePath));
  if (action === 'reset') return response(saveUserProfile(profilePath, { reset: true }));

  if (action === 'set') {
    const profilePatch = {};
    const preferencesPatch = {};
    const restrictionsPatch = {};

    if (flags.json) {
      const parsed = readJsonInput(flags.json);
      Object.assign(restrictionsPatch, parsed.restrictions);
      if (parsed.basics || parsed.profile) {
        Object.assign(profilePatch, parsed.basics ?? parsed.profile);
      } else {
        for (const k of ['gender', 'age', 'heightCm', 'weightKg', 'activity', 'goal', 'goutAlert', 'proteinTargetOverride']) {
          if (parsed[k] !== undefined) profilePatch[k] = parsed[k];
        }
      }
      if (parsed.preferences && typeof parsed.preferences === 'object') {
        Object.assign(preferencesPatch, parsed.preferences);
      }
    }

    if (flags.gender !== undefined) profilePatch.gender = flags.gender;
    if (flags.age !== undefined) profilePatch.age = Number(flags.age);
    if (flags.height !== undefined) profilePatch.heightCm = Number(flags.height);
    if (flags.weight !== undefined) profilePatch.weightKg = Number(flags.weight);
    if (flags.activity !== undefined) profilePatch.activity = Number(flags.activity);
    if (flags.goal !== undefined) profilePatch.goal = flags.goal;
    if (flags.gout !== undefined) {
      const b = parseBoolFlag(flags.gout);
      if (b === undefined) throw new Error('--gout 需要 true 或 false');
      profilePatch.goutAlert = b;
    }
    if (flags['protein-target'] !== undefined) {
      if (flags['protein-target'] === 'clear' || flags['protein-target'] === 'null' || flags['protein-target'] === '') {
        profilePatch.proteinTargetOverride = null;
      } else {
        const n = Number(flags['protein-target']);
        if (!Number.isFinite(n) || n <= 0) {
          throw new Error('--protein-target 必须为正数或 clear');
        }
        profilePatch.proteinTargetOverride = Math.round(n);
      }
    }

    if (flags.channels !== undefined) {
      preferencesPatch.channels = parseListFlag(flags.channels);
    }
    for (const key of ['allergies', 'dislikes']) {
      const value = flags[key] ?? (key === 'dislikes' ? flags.avoid : undefined);
      if (value === undefined) continue;
      if (typeof value !== 'string' || !value.trim()) throw new Error(`--${key} 需要关键词或 clear`);
      restrictionsPatch[key] = value === 'clear' ? [] : parseListFlag(value);
    }
    if (flags['add-dislike'] !== undefined) {
      const additions = parseListFlag(flags['add-dislike']);
      if (!additions.length) throw new Error('--add-dislike 需要忌口关键词');
      const old = loadUserProfile(profilePath).restrictions.dislikes;
      restrictionsPatch.dislikes = [...old, ...additions];
    }
    if (flags.budget !== undefined) preferencesPatch.dailyBudget = flags.budget === 'clear' ? null : Number(flags.budget);
    if (flags['prep-style']) preferencesPatch.prepStyle = flags['prep-style'];
    if (flags.notes !== undefined) preferencesPatch.notes = flags.notes;
    if (flags.rice !== undefined || flags.veggie !== undefined) {
      preferencesPatch.defaultBaseline = {};
      if (['none', 'small', 'medium', 'large'].includes(flags.rice)) {
        preferencesPatch.defaultBaseline.riceLevel = flags.rice;
      }
      if (flags.veggie !== undefined) {
        const b = parseBoolFlag(flags.veggie);
        if (b !== undefined) preferencesPatch.defaultBaseline.veggieOilSalt = b;
      }
    }

    if (![profilePatch, preferencesPatch, restrictionsPatch].some(patch => Object.keys(patch).length)) {
      throw new Error('未提供可更新的档案字段');
    }
    return response(saveUserProfile(profilePath, { profilePatch, preferencesPatch, restrictionsPatch }));
  }

  throw new Error(`未知 profile 子命令: ${action}（支持 get / set / reset）`);
}

// ------------------------------------------------------------
// Subcommand 2: catalog
// ------------------------------------------------------------

const eggs = ['鸡蛋', '鸭蛋', '鹅蛋', '鹌鹑蛋', '蛋液', '蛋黄', '蛋清', '全蛋'];
const shellfish = ['虾', '蟹', '甲壳', '贝'];
const mollusks = ['蚝', '蛤', '牡蛎'];
const fish = ['鱼', '鳕', '三文', '鲑', '鲈', '鲭', '巴沙'];
const allergenGroups = [
  ['豆', '豆制品', '大豆', '黄豆', '豆腐', '豆干', '豆浆', '大豆磷脂', '大豆油', '大豆蛋白', '酱油', '生抽', '老抽', '腐竹'],
  ['奶', '乳', '牛奶', '生牛乳', '乳清', '干酪', '奶酪', '黄油', '酪蛋白'],
  eggs, shellfish, mollusks, fish,
];
// 输入别名不直接参与子串匹配，避免“蛋”匹配“蛋白质”。
const seafood = ['海鲜', '海产品', '鱿', ...shellfish, ...mollusks, ...fish];
const aliases = new Map([
  ['蛋', eggs], ['蛋类', eggs], ['鸡蛋白', eggs], ['甲壳类', shellfish], ['鱼类', fish],
  ['海鲜', seafood], ['海产品', seafood],
]);

function allergenConflict(food, words) {
  const text = [food.name, food.rawName, food.raw?.ingredients_raw].join(' ').toLowerCase();
  return words.find(word => {
    const terms = aliases.get(word) ?? allergenGroups.find(group => group.includes(word)) ?? [word];
    return terms.some(term => text.includes(term.toLowerCase()));
  });
}

function cmdCatalog(flags) {
  const { foods } = loadSkillData();
  const channels = parseListFlag(flags.channel).map(c => c === '菜场/日常基础' ? '日常食物' : c);
  const categories = parseListFlag(flags.category);
  const excludes = parseListFlag(flags.exclude).map((s) => s.toLowerCase());
  const allergens = parseListFlag(flags['exclude-allergen']);
  if (flags['exclude-allergen'] !== undefined && !allergens.length) throw new Error('--exclude-allergen 需要过敏原关键词');
  const cleanOnly = !!flags.clean;
  const includeUnreliable = !!flags['include-unreliable'];

  const items = foods
    .filter(food => !allergens.length || (food.raw?.ingredients_raw?.trim() && !allergenConflict(food, allergens)))
    .map((food) => {
      const proteinGroup = classifyProteinGroup(food);
      const legalQtys = getLegalQtys(food);
      const defaultQty = food.portion.defaultAmount;
      const defaultServing = calcFoodServing(food, defaultQty);
      const reliable = isProteinReliable(food);
      return {
        id: food.id,
        name: food.name,
        platform: food.platform,
        category: food.category,
        proteinGroup,
        portionMode: food.portion.mode,
        unit: food.portion.unitLabel,
        legalQtys,
        defaultQty,
        packageNet: food.source === 'platform' ? `${food.packageNetAmount}${food.packageNetUnit}` : null,
        packagePrice: food.source === 'platform' ? food.priceCny : null,
        perDefault: {
          protein: round1(defaultServing.protein),
          kcal: defaultServing.kcal !== null ? Math.round(defaultServing.kcal) : null,
          fat: round1(defaultServing.fat),
          carb: round1(defaultServing.carb),
          sodium: defaultServing.sodium !== null ? Math.round(defaultServing.sodium) : null,
          cost: round2(defaultServing.cost),
        },
        prepEffort: food.prepEffort || 'cook',
        processingLevel: food.processingLevel,
        isLowProcessingLowSalt: food.isLowProcessingLowSalt,
        proteinReliable: reliable,
        riskTags: [
          ...food.displayRiskTags,
          ...(food.isHighPurine ? ['高嘌呤'] : []),
          ...(!reliable ? ['数据待核验(勿用于蛋白达标)'] : []),
        ],
      };
    })
    .filter((item) => {
      if (!includeUnreliable && !item.proteinReliable) return false;
      if (cleanOnly && (!item.isLowProcessingLowSalt || !item.proteinReliable)) return false;
      if (channels.length > 0 && !channels.includes(item.platform)) return false;
      if (categories.length > 0 && !categories.includes(item.category)) return false;
      if (excludes.length > 0) {
        const hay = `${item.id} ${item.name} ${item.proteinGroup} ${item.platform}`.toLowerCase();
        if (excludes.some((ex) => hay.includes(ex))) return false;
      }
      return true;
    });

  return {
    count: items.length,
    filters: { channels, categories, cleanOnly, excludes, allergens, includeUnreliable },
    items,
  };
}

// ------------------------------------------------------------
// Subcommand 3: eval (shared by build-html)
// ------------------------------------------------------------

export function evaluatePlan(planInput, { profileOverride = null, profilePath = DEFAULT_PROFILE_PATH } = {}) {
  const { foods: baseFoods, ...data } = loadSkillData();
  const { baselineConfig, portionConfig } = data;
  const savedProfileData = loadUserProfile(profilePath);

  const customFoods = Array.isArray(planInput.customFoods) ? planInput.customFoods : [];
  const byId = new Map(baseFoods.map(f => [f.id, f]));
  for (const cf of customFoods) {
    if (typeof cf.id !== 'string' || !cf.id.trim() || cf.id === '__proto__' || byId.has(cf.id) || !cf.name?.trim()) {
      throw new Error(`自定义食物 ID 重复或缺少有效 ID / 名称：${cf.id}`);
    }
    for (const key of ['price', 'kcal', 'protein', 'fat', 'carb', 'sodium']) {
      const value = cf[key];
      if (value != null && value !== '' && (!Number.isFinite(Number(value)) || Number(value) < 0)) {
        throw new Error(`自定义食物 ${cf.id} 的 ${key} 必须为非负数`);
      }
    }
    const food = normalizeCustomFood(cf);
    food.isHighPurine = cf.isHighPurine === true || cf.riskTags?.includes('高嘌呤');
    byId.set(food.id, food);
  }
  const allFoods = [...byId.values()];
  const { allergies: savedAllergies, dislikes } = savedProfileData.restrictions;
  const temporary = planInput.restrictions?.allergies ?? [];
  if (!Array.isArray(temporary) || temporary.some(word => typeof word !== 'string' || !word.trim())) {
    throw new Error('restrictions.allergies 应为非空关键词组成的数组');
  }
  const restrictions = { allergies: [...new Set(temporary.map(word => word.trim()))] };
  const allergies = [...new Set([...savedAllergies, ...restrictions.allergies])];
  const effectiveProfile = basicsOf({ ...savedProfileData.basics, ...(planInput.profile?.basics ?? planInput.profile),
    ...(profileOverride?.basics ?? profileOverride) });
  effectiveProfile.goutAlert ||= savedProfileData.basics.goutAlert || planInput.profile?.goutAlert === true;

  // Support shorthand planInput.proteinTarget if proteinTargetOverride not explicitly set
  if (
    effectiveProfile.proteinTargetOverride == null &&
    planInput.proteinTarget != null &&
    Number(planInput.proteinTarget) > 0
  ) {
    effectiveProfile.proteinTargetOverride = Math.round(Number(planInput.proteinTarget));
  }

  const targets = computeTargets(effectiveProfile);
  const proteinPreferredMin = Math.round(targets.proteinTarget * 0.95);
  const proteinPreferredMax = Math.round(targets.proteinTarget * 1.1);
  const proteinPreferredRange = [proteinPreferredMin, proteinPreferredMax];
  const rawDays = Array.isArray(planInput.days) ? planInput.days : [];
  if (rawDays.length < 1 || rawDays.length > MAX_DAYS) {
    throw new Error(`规划天数必须在 1–${MAX_DAYS} 天之间，当前为 ${rawDays.length} 天`);
  }

  const defaultBaseline = savedProfileData.preferences.defaultBaseline || DEFAULT_BASELINE_STATE;
  const illegalEntries = [];
  const unreliableEntries = [];
  const dayResults = [];
  const dayTotals = [];
  const normalizedDays = [];

  let sumProtein = 0;
  let sumKcal = 0;


  rawDays.forEach((rawDay, idx) => {
    const dayNum = idx + 1;
    const stateObj = rawDay.state || rawDay;
    const baselineState = {
      riceLevel: stateObj.baselineState?.riceLevel ?? defaultBaseline.riceLevel,
      veggieOilSalt:
        stateObj.baselineState?.veggieOilSalt !== undefined
          ? !!stateObj.baselineState.veggieOilSalt
          : !!defaultBaseline.veggieOilSalt,
    };
    const selections = stateObj.selections;
    if (!selections || typeof selections !== 'object' || Array.isArray(selections)) throw new Error(`Day ${dayNum} 缺少有效 selections`);
    if (!baselineConfig.rice.levels.some(l => l.key === baselineState.riceLevel) ||
        (stateObj.baselineState?.veggieOilSalt !== undefined && typeof stateObj.baselineState.veggieOilSalt !== 'boolean')) {
      throw new Error(`Day ${dayNum} 底盘设置无效`);
    }
    const validSelections = {};
    const dayIllegal = [];
    const dayUnreliable = [];

    for (const [foodId, qty] of Object.entries(selections)) {
      const food = byId.get(foodId);
      if (!food) {
        dayIllegal.push({ code: 'UNKNOWN_FOOD', day: dayNum, foodId, qty, reason: '未知商品 ID' });
        continue;
      }
      const entry = { day: dayNum, foodId, name: food.name, qty };
      if (effectiveProfile.goutAlert && food.isHighPurine) {
        dayIllegal.push({ ...entry, code: 'GOUT_CONFLICT', reason: '已开启痛风提醒，须替换高嘌呤食物' });
      }
      for (const [type, words] of Object.entries({ allergies, dislikes })) {
        const text = [food.name, food.rawName].join(' ').toLowerCase();
        const keyword = type === 'allergies' ? allergenConflict(food, words) : words.find(word => text.includes(word.toLowerCase()));
        if (!keyword && type === 'allergies' && words.length && food.source !== 'custom' && !food.raw?.ingredients_raw?.trim()) {
          dayIllegal.push({ ...entry, code: 'UNKNOWN_INGREDIENTS', reason: '缺配料表，无法核实过敏风险，请替换' });
        }
        if (keyword) dayIllegal.push({ ...entry, code: 'RESTRICTION_CONFLICT', type, keyword, reason: `命中${type === 'allergies' ? '过敏' : '忌口'}关键词：${keyword}` });
      }
      if (food.portion.mode === 'weight' && qty < 15) {
        dayIllegal.push({ ...entry, code: 'UNIT_MISMATCH', unit: food.portion.unitLabel,
          reason: '请按克或毫升填写重量，勿填份数（至少 15 克或毫升）' });
        continue;
      }
      if (food.portion.mode === 'count' && qty > 20) {
        const unit = food.portion.unitLabel;
        dayIllegal.push({ ...entry, code: 'UNIT_MISMATCH', unit, reason: `请按「${unit}」填写件数，不要填克重` });
        continue;
      }
      if (!isStrictValidQty(food, qty)) {
        dayIllegal.push({
          code: 'INVALID_QTY', day: dayNum,
          foodId,
          name: food.name,
          qty,
          legalQtys: getLegalQtys(food),
          reason: `非法份量（合法候选: ${getLegalQtys(food).join(', ')}）`,
        });
        continue;
      }
      if (!isProteinReliable(food)) {
        dayUnreliable.push({
          day: dayNum,
          foodId,
          name: food.name,
          reasons: food.reviewReasons,
        });
      }
      validSelections[foodId] = qty;
    }

    illegalEntries.push(...dayIllegal);
    unreliableEntries.push(...dayUnreliable);

    const totals = computeTotals({
      foods: allFoods,
      selections: validSelections,
      baselineState,
      baselineConfig,
      targets,
    });
    dayTotals.push(totals);
    normalizedDays.push({ baselineState, selections: validSelections });

    const totalProtein = round1(totals.totalProtein);
    const totalKcal = Math.round(totals.totalKcal);
    const proteinStatus =
      totals.totalProtein < targets.proteinMin
        ? 'low'
        : totals.totalProtein > targets.proteinMax
          ? 'high'
          : 'ok';
    const proteinPreferredStatus =
      totals.totalProtein < proteinPreferredMin
        ? 'low'
        : totals.totalProtein > proteinPreferredMax
          ? 'high'
          : 'ok';
    const kcalStatus =
      totals.totalKcal < targets.kcalMin
        ? 'low'
        : totals.totalKcal > targets.kcalMax
          ? 'high'
          : 'ok';

    const sodiumStatus = totals.limits.sodiumExceeded
      ? 'exceeded'
      : totals.limits.sodiumMaybeHigh
        ? 'maybe_high'
        : 'ok';
    const dayAlerts = totals.limits.sodiumMaybeHigh
      ? [...totals.alerts, { key: 'sodium-maybe-high', tone: 'info', text: '钠可能偏高' }]
      : [...totals.alerts];

    const extraStapleItems = totals.selectedItems
      .filter((it) => it.food.category === '主食')
      .map((it) => it.food.id);
    const stapleStacked = baselineState.riceLevel !== 'none' && extraStapleItems.length > 1;

    const warnAlerts = dayAlerts.filter((a) => a.tone === 'warn');
    const mainProteinIds = totals.selectedItems
      .filter((it) => {
        const g = classifyProteinGroup(it.food);
        return ['鱼', '虾', '禽', '牛', '猪', '豆'].includes(g);
      })
      .map((it) => it.food.id);
    const proteinGroups = Array.from(
      new Set(totals.selectedItems.map((it) => classifyProteinGroup(it.food)))
    );

    const dayPassed =
      dayIllegal.length === 0 &&
      dayUnreliable.length === 0 &&
      !totals.missing.protein && proteinStatus === 'ok' &&
      warnAlerts.length === 0;

    sumProtein += totals.totalProtein;
    sumKcal += totals.totalKcal;


    dayResults.push({
      day: dayNum,
      passed: dayPassed,
      baselineState,
      protein: totalProtein,
      proteinTarget: targets.proteinTarget,
      proteinRange: [targets.proteinMin, targets.proteinMax],
      proteinPreferredRange,
      proteinGap: round1(totals.totalProtein - targets.proteinTarget),
      proteinStatus,
      proteinPreferredStatus,
      kcal: totalKcal,
      kcalRange: [targets.kcalMin, targets.kcalMax],
      kcalStatus,
      kcalGap: totalKcal - targets.kcalTarget,
      fatGap: round1(totals.totalFat - targets.fatCap),
      fatStatus: totals.limits.fatExceeded ? 'high' : 'ok',
      carbGap: round1(totals.totalCarb - targets.carbMax),
      carbStatus: totals.limits.carbExceeded ? 'high' : 'ok',
      sodiumGap: totals.totalSodiumRange.map(n => Math.round(n - targets.sodiumGuideCap)),
      fat: round1(totals.totalFat),
      fatCap: targets.fatCap,
      carb: round1(totals.totalCarb),
      carbMax: targets.carbMax,
      sodiumRange: [Math.round(totals.totalSodiumRange[0]), Math.round(totals.totalSodiumRange[1])],
      sodiumGuideCap: targets.sodiumGuideCap,
      sodiumStatus,
      sodiumMaybeHigh: totals.limits.sodiumMaybeHigh,
      extraStapleCount: extraStapleItems.length,
      stapleStacked,
      selCost: round2(totals.selCost),
      missing: totals.missing,
      alerts: dayAlerts,
      proteinGroups,
      mainProteinIds,
      items: totals.selectedItems.map((it) => ({
        id: it.food.id,
        name: it.food.name,
        qty: it.qty,
        label: it.serving.label.full,
        protein: round1(it.serving.protein),
        kcal: it.serving.kcal !== null ? Math.round(it.serving.kcal) : null,
        cost: round2(it.serving.cost),
      })),
    });
  });

  // Detect consecutive days repeating the same main dinner protein item
  const consecutiveRepeats = [];
  for (let i = 1; i < dayResults.length; i += 1) {
    const prevSet = new Set(dayResults[i - 1].mainProteinIds);
    const repeated = dayResults[i].mainProteinIds.filter((id) => prevSet.has(id));
    if (repeated.length > 0) {
      consecutiveRepeats.push({
        days: [i, i + 1],
        foodIds: repeated,
      });
    }
  }

  const dayCount = dayResults.length;
  const allDaysPassed = dayResults.every((d) => d.passed);
  const shopping = computeShoppingList({ days: normalizedDays, foods: allFoods, portionConfig });
  const warnings = dayResults.flatMap(d => [
    ...(d.proteinStatus === 'ok' ? [] : [`Day ${d.day} 蛋白 ${d.protein}g，${d.proteinGap < 0 ? '低于' : '高于'}目标 ${d.proteinTarget}g`]),
    ...(d.kcalStatus === 'ok' ? [] : [`Day ${d.day} 热量 ${d.kcal} 大卡，距目标 ${d.kcalGap} 大卡`]),
    ...d.alerts.map(a => `Day ${d.day} ${a.text}`),
  ]);

  return {
    ok: illegalEntries.length === 0,
    data, shopping, warnings,
    restrictions,
    planSummary: typeof planInput.planSummary === 'string' ? planInput.planSummary : '',
    allDaysPassed,
    profile: effectiveProfile,
    targets,
    summary: {
      ...shopping.totals,
      avgProtein: round1(sumProtein / dayCount),
      avgKcal: Math.round(sumKcal / dayCount),
      avgCost: round2(shopping.totals.totalEatCost / dayCount),
      totalCost: shopping.totals.totalEatCost,
      hasMissingCost: shopping.totals.hasUnpricedItems,
      costNote: '食用成本按消耗折算，结账按实际采购量估算；均不含底盘与未计价项。',
    },
    illegalEntries,
    unreliableEntries,
    consecutiveRepeats,
    days: dayResults,
    dayTotals,
    baselineConfig,
    normalizedDays,
    customFoods,
  };
}

function runPlan(cmd, flags) {
  if (!flags.plan) {
    throw new Error('缺少 --plan <json-or-file> 参数');
  }
  const planInput = readJsonInput(flags.plan);
  const profileOverride = flags.profile ? readJsonInput(flags.profile) : null;
  const profilePath = flags['profile-file'] ? path.resolve(flags['profile-file']) : DEFAULT_PROFILE_PATH;
  const result = evaluatePlan(planInput, { profileOverride, profilePath });
  if (cmd === 'eval' || cmd === 'validate') {
    const { normalizedDays, dayTotals, baselineConfig, data, shopping, ...report } = result;
    if (cmd === 'eval') report.ok &&= report.unreliableEntries.length === 0;
    if (cmd === 'validate') {
      report.errors = report.illegalEntries;
      delete report.illegalEntries;
      if (!report.ok) process.exitCode = 1;
    }
    return report;
  }
  if (!result.ok) throw Object.assign(new Error('方案未通过校验，已中止交付'), { details: result.illegalEntries });
  if (cmd === 'shopping-list') return shoppingMarkdown(result.shopping);
  if (cmd === 'render-card') return cmdRenderCard(flags, result);
  const outPath = path.resolve(flags.out || path.join(dataHome, 'jinjin-plan.html'));
  return deliver(result, outPath, flags.token, profilePath);
}

function shoppingMarkdown({ totals, groups }) {
  const money = n => n == null ? '未计价' : `¥${n.toFixed(2)}`;
  const lines = [`# ${totals.dayCount} 天采购清单`, '', `食用成本 ${money(totals.totalEatCost)} · 预计结账 ${money(totals.totalCheckoutCost)}（不含底盘）`];
  if (totals.hasUnpricedItems) lines.push(`另有 ${totals.unpricedCount} 项未计价，未计入合计。`);
  for (const { channel, items } of groups) {
    lines.push('', `## ${channel}`);
    for (const item of items) {
      const need = `${item.totalNeeded}${item.unit}`;
      const buy = item.buyPacks == null ? `建议买 ${need}` : `买 ${item.buyPacks}${item.packageUnit || '件'}（需 ${need}，预计剩余 ${item.remainderAmount}${item.unit}）`;
      lines.push(`- ${item.name}：${buy} · ${money(item.checkoutCost)}`);
    }
  }
  return lines.join('\n') + '\n';
}

// ------------------------------------------------------------
// Subcommand 5: render-card (zero-JS inline widget HTML fragment)
// ------------------------------------------------------------

function cmdRenderCard(flags, evalRes) {

  const html = renderPlateCardHtml({ evalRes });

  if (flags.out) {
    writePrivate(flags.out, html);
  }

  return html;
}

// ------------------------------------------------------------
// CLI Entrypoint
// ------------------------------------------------------------

function printUsage() {
  console.log(`斤斤有味 Skill CLI

用法:
  node scripts/cli.mjs env
  node scripts/cli.mjs profile get | reset
  node scripts/cli.mjs profile set [--add-dislike 虾] [--allergies 花生] [--gout true] [--json <file>]
  node scripts/cli.mjs profile set [--weight 65] [--goal cut] [--protein-target 100|clear] [--channels 日常食物,盒马] [--avoid 虾,坚果] [--rice medium] [--veggie true]
  node scripts/cli.mjs catalog [--channel 日常食物,盒马] [--clean] [--exclude-allergen 豆,奶] [--exclude 虾] [--category 正餐蛋白]
  node scripts/cli.mjs shopping-list --plan <json-or-file>
  node scripts/cli.mjs validate --plan <json-or-file> [--profile <json-or-file>]
  node scripts/cli.mjs build-html --plan <json-or-file> --out <path> [--token <token>]
  node scripts/cli.mjs render-card --plan <json-or-file> [--out <path>]`);
}

export function main(argv = process.argv.slice(2)) {
  const { positional, flags } = parseArgs(argv);
  const cmd = positional[0];
  if (!cmd || flags.help || flags.h) {
    printUsage();
    process.exit(0);
  }

  try {
    let result;
    if (cmd === 'env') {
      const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
      result = { ok: true, skillVersion: pkg.version, nodeVersion: process.versions.node };
    } else if (cmd === 'profile') {
      result = cmdProfile(positional.slice(1), flags);
    } else if (cmd === 'catalog') {
      result = cmdCatalog(flags);
    } else if (['eval', 'validate', 'shopping-list', 'build-html', 'render-card'].includes(cmd)) {
      result = runPlan(cmd, flags);
      if (typeof result === 'string') return process.stdout.write(result);
    } else {
      throw new Error(`未知子命令: ${cmd}`);
    }
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    const errObj = { ok: false, error: err.message };
    if (err.details) errObj.details = err.details;
    process.exitCode = 1;
    if (cmd === 'validate') {
      console.log(JSON.stringify({ ok: false, errors: [{ code: 'INVALID_INPUT', reason: err.message }] }, null, 2));
    } else {
      console.error(JSON.stringify(errObj, null, 2));
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
