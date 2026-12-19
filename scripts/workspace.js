// ============================================================
// 斤斤有味 · Phase 4 多日工作区与方案存取（纯函数 ESM，零 DOM 依赖）
// ============================================================

import {
  DEFAULT_PROFILE,
  DEFAULT_BASELINE_STATE,
  computeTotals,
  isValidQty,
} from './engine.js';

export const WORKSPACE_STORAGE_KEY = 'jinjin_workspace_v1';
export const SAVED_PLANS_STORAGE_KEY = 'jinjin_saved_plans_v1';
export const SETTINGS_STORAGE_KEY = 'jinjin_settings_v1';
export const LAST_INJECTED_TOKEN_KEY = 'jinjin_last_injected_token_v1';
export const LEGACY_V4_KEY = 'jjyw_state_v4';
export const LEGACY_V3_KEY = 'jjyw_state_v3';

export const MAX_DAYS = 7;

let idSeq = 0;

export function generateId(prefix = 'id') {
  idSeq += 1;
  return `${prefix}-${Date.now()}-${idSeq}-${Math.random().toString(36).slice(2, 7)}`;
}

export function cloneDailyState(dailyState = {}, defaultBaseline = DEFAULT_BASELINE_STATE) {
  const base = dailyState?.baselineState || {};
  const rawSel = dailyState?.selections;
  const selections = {};
  if (rawSel && typeof rawSel === 'object') {
    for (const [k, v] of Object.entries(rawSel)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
        selections[k] = v;
      }
    }
  }
  return {
    baselineState: {
      riceLevel: base.riceLevel ?? defaultBaseline.riceLevel,
      veggieOilSalt:
        base.veggieOilSalt !== undefined
          ? !!base.veggieOilSalt
          : !!defaultBaseline.veggieOilSalt,
    },
    selections,
  };
}

export function createDayPlan(dailyState = {}, defaultBaseline = DEFAULT_BASELINE_STATE, id = null) {
  return {
    id: id || generateId('day'),
    state: cloneDailyState(dailyState, defaultBaseline),
  };
}

export function cloneDayPlan(dayPlan, defaultBaseline = DEFAULT_BASELINE_STATE, preserveId = false) {
  return {
    id: preserveId && dayPlan?.id ? dayPlan.id : generateId('day'),
    state: cloneDailyState(dayPlan?.state, defaultBaseline),
  };
}

export function cloneDayPlans(days = [], defaultBaseline = DEFAULT_BASELINE_STATE, preserveIds = false) {
  if (!Array.isArray(days) || days.length === 0) {
    return [createDayPlan({}, defaultBaseline)];
  }
  return days.slice(0, MAX_DAYS).map((d) => cloneDayPlan(d, defaultBaseline, preserveIds));
}

export function createDefaultWorkspace(defaultBaseline = DEFAULT_BASELINE_STATE) {
  const firstDay = createDayPlan({}, defaultBaseline);
  return {
    days: [firstDay],
    activeDayId: firstDay.id,
    sourcePlanId: null,
    isDirty: false,
  };
}

export function normalizeWorkspace(raw, defaultBaseline = DEFAULT_BASELINE_STATE) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.days) || raw.days.length === 0) {
    return createDefaultWorkspace(defaultBaseline);
  }
  const days = cloneDayPlans(raw.days, defaultBaseline, true);
  const hasActive = days.some((d) => d.id === raw.activeDayId);
  return {
    days,
    activeDayId: hasActive ? raw.activeDayId : days[0].id,
    sourcePlanId: typeof raw.sourcePlanId === 'string' && raw.sourcePlanId ? raw.sourcePlanId : null,
    isDirty: !!raw.isDirty,
  };
}

export function getActiveDay(workspace) {
  if (!workspace || !Array.isArray(workspace.days) || workspace.days.length === 0) return null;
  return workspace.days.find((d) => d.id === workspace.activeDayId) || workspace.days[0];
}

export function getActiveDayIndex(workspace) {
  if (!workspace || !Array.isArray(workspace.days) || workspace.days.length === 0) return 0;
  const idx = workspace.days.findIndex((d) => d.id === workspace.activeDayId);
  return idx >= 0 ? idx : 0;
}

/**
 * Add a day to workspace ('copy' clones active day; 'blank' creates default empty day).
 * Returns new workspace object (immutable update).
 */
export function addDayToWorkspace(workspace, mode = 'copy', defaultBaseline = DEFAULT_BASELINE_STATE) {
  if (!workspace || workspace.days.length >= MAX_DAYS) {
    return workspace;
  }
  const activeDay = getActiveDay(workspace);
  const newDay =
    mode === 'blank'
      ? createDayPlan({}, defaultBaseline)
      : createDayPlan(activeDay ? activeDay.state : {}, defaultBaseline);

  return {
    ...workspace,
    days: [...workspace.days, newDay],
    activeDayId: newDay.id,
    isDirty: true,
  };
}

/**
 * Delete a day by id (cannot delete if only 1 day remains).
 * Focuses the adjacent day automatically.
 */
export function deleteDayFromWorkspace(workspace, dayId) {
  if (!workspace || workspace.days.length <= 1) return workspace;
  const idx = workspace.days.findIndex((d) => d.id === dayId);
  if (idx === -1) return workspace;
  const nextDays = workspace.days.filter((d) => d.id !== dayId);
  const nextIdx = Math.min(idx, nextDays.length - 1);
  return {
    ...workspace,
    days: nextDays,
    activeDayId: nextDays[nextIdx].id,
    isDirty: true,
  };
}

/**
 * Find food IDs in selections that no longer exist in the current catalog (e.g. deleted custom foods),
 * and also return valid selections.
 */
export function partitionSelections(foods, rawSelections = {}) {
  const byId = new Map(foods.map((f) => [f.id, f]));
  const validSelections = {};
  const invalidFoodIds = [];
  if (!rawSelections || typeof rawSelections !== 'object') {
    return { validSelections, invalidFoodIds };
  }
  for (const [id, qty] of Object.entries(rawSelections)) {
    const food = byId.get(id);
    if (!food) {
      if (typeof qty === 'number' && Number.isFinite(qty) && qty > 0) {
        invalidFoodIds.push(id);
      }
      continue;
    }
    if (isValidQty(food, qty)) {
      validSelections[id] = qty;
    }
  }
  return { validSelections, invalidFoodIds };
}

/**
 * Sanitize known food quantities while preserving unknown/deleted food IDs so the UI can show
 * the "已失效食材" fallback and let the user remove them explicitly.
 */
export function sanitizeDaySelectionsPreservingInvalid(foods, rawSelections = {}) {
  const byId = new Map(foods.map((f) => [f.id, f]));
  const result = {};
  if (!rawSelections || typeof rawSelections !== 'object') return result;
  for (const [id, qty] of Object.entries(rawSelections)) {
    if (typeof qty !== 'number' || !Number.isFinite(qty) || qty <= 0) continue;
    const food = byId.get(id);
    if (!food) {
      result[id] = qty;
    } else if (isValidQty(food, qty)) {
      result[id] = qty;
    }
  }
  return result;
}

/**
 * Compute real-time derived summary (daily averages for multi-day, exact for 1-day) for a SavedMealPlan.
 */
export function computePlanSummary(plan, { foods, baselineConfig, targets }) {
  const days = Array.isArray(plan?.days) && plan.days.length > 0 ? plan.days : [];
  const dayCount = days.length || 1;
  let sumProtein = 0;
  let sumKcal = 0;
  let sumCost = 0;
  let hasMissingCost = false;
  let invalidCount = 0;

  for (const day of days) {
    const { invalidFoodIds } = partitionSelections(foods, day.state?.selections || {});
    invalidCount += invalidFoodIds.length;
    const totals = computeTotals({
      foods,
      selections: day.state?.selections || {},
      baselineState: day.state?.baselineState || DEFAULT_BASELINE_STATE,
      baselineConfig,
      targets,
    });
    sumProtein += totals.totalProtein;
    sumKcal += totals.totalKcal;
    sumCost += totals.selCost;
    if (totals.missing.cost) hasMissingCost = true;
  }

  return {
    dayCount,
    isMultiDay: dayCount >= 2,
    avgProtein: sumProtein / dayCount,
    avgKcal: sumKcal / dayCount,
    avgCost: sumCost / dayCount,
    hasMissingCost,
    invalidCount,
  };
}

/**
 * Create or overwrite a saved plan (strict deep copy snapshot).
 */
export function upsertSavedPlan(
  savedPlans,
  {
    name,
    days,
    overwriteId = null,
    defaultBaseline = DEFAULT_BASELINE_STATE,
    now = Date.now(),
  }
) {
  const trimmedName = String(name || '').trim() || (days.length >= 2 ? `${days.length}日饮食方案` : '日方案');
  const snapshotDays = cloneDayPlans(days, defaultBaseline, false);

  if (overwriteId) {
    const existing = savedPlans.find((p) => p.id === overwriteId);
    if (existing) {
      const updated = {
        ...existing,
        name: trimmedName,
        days: snapshotDays,
        updatedAt: now,
      };
      const nextList = savedPlans.map((p) => (p.id === overwriteId ? updated : p));
      return { savedPlans: nextList, savedPlan: updated };
    }
  }

  const created = {
    id: generateId('plan'),
    name: trimmedName,
    days: snapshotDays,
    createdAt: now,
    updatedAt: now,
  };
  return {
    savedPlans: [created, ...savedPlans],
    savedPlan: created,
  };
}

export function renameSavedPlan(savedPlans, planId, newName, now = Date.now()) {
  const trimmed = String(newName || '').trim();
  if (!trimmed) return savedPlans;
  return savedPlans.map((p) =>
    p.id === planId ? { ...p, name: trimmed, updatedAt: now } : p
  );
}

export function deleteSavedPlan(savedPlans, planId) {
  return savedPlans.filter((p) => p.id !== planId);
}

/**
 * Apply a saved plan onto the current workspace.
 * mode:
 * - 'overwrite': replace entire workspace with plan.days, focus Day 1, set sourcePlanId = plan.id, isDirty = false
 * - 'replace_active': (single-day plan into multi-day workspace) replace active day's state, keep other days, isDirty = true
 * - 'append': (single-day plan into multi-day workspace, < 7 days) append as new day, switch to it, isDirty = true
 */
export function applySavedPlanToWorkspace(
  workspace,
  plan,
  mode = 'overwrite',
  defaultBaseline = DEFAULT_BASELINE_STATE
) {
  if (!plan || !Array.isArray(plan.days) || plan.days.length === 0) return workspace;

  if (mode === 'replace_active') {
    const srcState = cloneDailyState(plan.days[0].state, defaultBaseline);
    const activeId = getActiveDay(workspace)?.id;
    const nextDays = workspace.days.map((d) =>
      d.id === activeId ? { ...d, state: srcState } : d
    );
    return {
      ...workspace,
      days: nextDays,
      isDirty: true,
    };
  }

  if (mode === 'append') {
    if (workspace.days.length >= MAX_DAYS) return workspace;
    const newDay = createDayPlan(plan.days[0].state, defaultBaseline);
    return {
      ...workspace,
      days: [...workspace.days, newDay],
      activeDayId: newDay.id,
      isDirty: true,
    };
  }

  // Default: 'overwrite'
  const nextDays = cloneDayPlans(plan.days, defaultBaseline, false);
  return {
    days: nextDays,
    activeDayId: nextDays[0].id,
    sourcePlanId: plan.id,
    isDirty: false,
  };
}

/**
 * Storage load + lossless migration from legacy single-day keys (jjyw_state_v4 / jjyw_state_v3).
 * Accepts a storage interface (defaults to window.localStorage) for easy unit testing.
 * When injectedPayload contains a new planToken (different from LAST_INJECTED_TOKEN_KEY),
 * it takes priority over existing localStorage workspace/profile so freshly generated offline
 * HTML files always display the newly recommended plan while preserving future edits.
 */
export function loadWorkspaceBundle(
  storage,
  defaultBaseline = DEFAULT_BASELINE_STATE,
  injectedPayload = null
) {
  const emptySettings = {
    profile: { ...DEFAULT_PROFILE, ...injectedPayload?.profile },
    customFoods: Array.isArray(injectedPayload?.customFoods) ? injectedPayload.customFoods : [],
    riceHintShown: false,
  };

  let savedPlans = [];
  if (storage) {
    try {
      const rawPlans = storage.getItem(SAVED_PLANS_STORAGE_KEY);
      if (rawPlans) {
        const parsed = JSON.parse(rawPlans);
        if (Array.isArray(parsed)) {
          savedPlans = parsed.filter(
            (p) => p && typeof p.id === 'string' && Array.isArray(p.days) && p.days.length > 0
          );
        }
      }
    } catch {
      savedPlans = [];
    }
  }

  let settings = { ...emptySettings };
  if (storage) {
    try {
      const rawSettings = storage.getItem(SETTINGS_STORAGE_KEY);
      if (rawSettings) {
        const parsed = JSON.parse(rawSettings);
        settings = {
          profile: { ...DEFAULT_PROFILE, ...(parsed.profile || {}) },
          customFoods: Array.isArray(parsed.customFoods) ? parsed.customFoods : [],
          riceHintShown: !!parsed.riceHintShown,
        };
      }
    } catch {
      settings = { ...emptySettings };
    }
  }

  // Check if an injected initial payload with a fresh planToken is provided
  const injectedToken =
    injectedPayload && typeof injectedPayload.planToken === 'string' && injectedPayload.planToken.trim()
      ? injectedPayload.planToken.trim()
      : null;

  if (injectedPayload?.workspace) {
    let hasWorkspace = false;
    let lastToken = null;
    if (storage) {
      try {
        hasWorkspace = !!storage.getItem(WORKSPACE_STORAGE_KEY);
        lastToken = storage.getItem(LAST_INJECTED_TOKEN_KEY);
      } catch {
        lastToken = null;
      }
    }
    if (!hasWorkspace || (injectedToken && lastToken !== injectedToken)) {
      const injectedWorkspace = normalizeWorkspace(injectedPayload.workspace, defaultBaseline);
      const mergedProfile = {
        ...settings.profile,
        ...(injectedPayload.profile || {}),
      };
      const mergedCustomFoods = Array.isArray(injectedPayload.customFoods) && injectedPayload.customFoods.length > 0
        ? [
            ...injectedPayload.customFoods,
            ...settings.customFoods.filter(
              (cf) => !injectedPayload.customFoods.some((icf) => icf.id === cf.id)
            ),
          ]
        : settings.customFoods;
      const injectedSettings = {
        ...settings,
        profile: mergedProfile,
        customFoods: mergedCustomFoods,
      };
      if (storage) {
        try {
          storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(injectedWorkspace));
          storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(injectedSettings));
          if (injectedToken) storage.setItem(LAST_INJECTED_TOKEN_KEY, injectedToken);
        } catch {
          // Ignore storage quota / private browsing errors
        }
      }
      return {
        workspace: injectedWorkspace,
        savedPlans,
        settings: injectedSettings,
        migratedFrom: null,
        appliedInjectedToken: injectedToken,
      };
    }
  }

  if (!storage) {
    return {
      workspace: createDefaultWorkspace(defaultBaseline),
      savedPlans: [],
      settings: emptySettings,
      migratedFrom: null,
      appliedInjectedToken: null,
    };
  }

  // Check if new workspace key already exists
  try {
    const rawWs = storage.getItem(WORKSPACE_STORAGE_KEY);
    if (rawWs) {
      const parsedWs = JSON.parse(rawWs);
      if (parsedWs && Array.isArray(parsedWs.days) && parsedWs.days.length > 0) {
        return {
          workspace: normalizeWorkspace(parsedWs, defaultBaseline),
          savedPlans,
          settings,
          migratedFrom: null,
        };
      }
    }
  } catch {
    // Fall through to legacy migration or default
  }

  // Attempt lossless migration from LEGACY_V4_KEY
  try {
    const legacyV4Raw = storage.getItem(LEGACY_V4_KEY);
    if (legacyV4Raw) {
      const legacy = JSON.parse(legacyV4Raw);
      const migratedSettings = {
        profile: { ...DEFAULT_PROFILE, ...(legacy.profile || {}) },
        customFoods: Array.isArray(legacy.customFoods) ? legacy.customFoods : [],
        riceHintShown: !!legacy.riceHintShown,
      };
      const firstDay = createDayPlan(
        {
          baselineState: legacy.baselineState || defaultBaseline,
          selections: legacy.selections || {},
        },
        defaultBaseline
      );
      const hasSelections = Object.keys(firstDay.state.selections).length > 0;
      const migratedWorkspace = {
        days: [firstDay],
        activeDayId: firstDay.id,
        sourcePlanId: null,
        isDirty: hasSelections,
      };

      // Persist new keys and verify before removing legacy key
      storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(migratedWorkspace));
      storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(migratedSettings));

      const verifyRaw = storage.getItem(WORKSPACE_STORAGE_KEY);
      const verifyParsed = verifyRaw ? JSON.parse(verifyRaw) : null;
      if (verifyParsed && Array.isArray(verifyParsed.days) && verifyParsed.days.length === 1) {
        storage.removeItem(LEGACY_V4_KEY);
      }

      return {
        workspace: migratedWorkspace,
        savedPlans,
        settings: migratedSettings,
        migratedFrom: LEGACY_V4_KEY,
      };
    }
  } catch {
    // Ignore corrupt legacy v4
  }

  // Attempt migration from LEGACY_V3_KEY
  try {
    const legacyV3Raw = storage.getItem(LEGACY_V3_KEY);
    if (legacyV3Raw) {
      const legacy = JSON.parse(legacyV3Raw);
      const migratedProfile = legacy.profile
        ? { ...DEFAULT_PROFILE, ...legacy.profile }
        : { ...DEFAULT_PROFILE };
      delete migratedProfile.dailyBudgetCny;
      const migratedCustom = Array.isArray(legacy.customFoods)
        ? legacy.customFoods.map((cf) => ({
            id: cf.id || generateId('custom'),
            name: cf.name || '自定义食物',
            unit: cf.unit || '份',
            category: cf.category || '正餐蛋白',
            price: cf.perUnit?.price ?? cf.price ?? null,
            protein: cf.perUnit?.protein ?? cf.protein ?? 0,
            kcal: cf.perUnit?.kcal ?? cf.kcal ?? 0,
            carb: cf.perUnit?.carb ?? cf.carb ?? null,
            fat: cf.perUnit?.fat ?? cf.fat ?? null,
            sodium: cf.perUnit?.sodiumRaw ?? cf.sodium ?? null,
          }))
        : [];
      const migratedSettings = {
        profile: migratedProfile,
        customFoods: migratedCustom,
        riceHintShown: false,
      };
      const migratedWorkspace = createDefaultWorkspace(defaultBaseline);
      storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(migratedWorkspace));
      storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(migratedSettings));
      const verifyRaw = storage.getItem(WORKSPACE_STORAGE_KEY);
      if (verifyRaw) {
        storage.removeItem(LEGACY_V3_KEY);
      }
      return {
        workspace: migratedWorkspace,
        savedPlans,
        settings: migratedSettings,
        migratedFrom: LEGACY_V3_KEY,
      };
    }
  } catch {
    // Ignore corrupt legacy v3
  }

  return {
    workspace: createDefaultWorkspace(defaultBaseline),
    savedPlans,
    settings,
    migratedFrom: null,
  };
}

export function saveWorkspaceToStorage(storage, workspace) {
  if (!storage) return;
  try {
    storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(workspace));
  } catch {
    // Ignore quota / private browsing errors
  }
}

export function savePlansToStorage(storage, savedPlans) {
  if (!storage) return;
  try {
    storage.setItem(SAVED_PLANS_STORAGE_KEY, JSON.stringify(savedPlans));
  } catch {
    // Ignore quota / private browsing errors
  }
}

export function saveSettingsToStorage(storage, settings) {
  if (!storage) return;
  try {
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota / private browsing errors
  }
}

/**
 * Serialize current workspace and effective profile into a compact, versioned text block
 * for pasting back to an AI agent to perform partial re-planning without losing manual edits.
 */
export function serializeWorkspaceForAI({
  workspace,
  profile,
  foods,
  baselineConfig,
  targets,
  customFoods = [],
}) {
  const days = Array.isArray(workspace?.days) && workspace.days.length > 0 ? workspace.days : [];
  const usedCustomIds = new Set();
  const daySummaries = [];
  const compactDays = days.map((d, idx) => {
    const baselineState = d.state?.baselineState || DEFAULT_BASELINE_STATE;
    const selections = {};
    for (const [foodId, qty] of Object.entries(d.state?.selections || {})) {
      if (typeof qty === 'number' && Number.isFinite(qty) && qty > 0) {
        selections[foodId] = qty;
        if (foodId.startsWith('custom-')) usedCustomIds.add(foodId);
      }
    }
    const totals = computeTotals({
      foods,
      selections,
      baselineState,
      baselineConfig,
      targets,
    });
    const costStr = `¥${totals.selCost.toFixed(1)}${totals.missing.cost ? '+' : ''}`;
    daySummaries.push(
      `Day ${idx + 1}: 蛋白${Math.round(totals.totalProtein)}g/${Math.round(totals.totalKcal)}大卡/${costStr}`
    );
    return {
      day: idx + 1,
      baselineState: {
        riceLevel: baselineState.riceLevel,
        veggieOilSalt: !!baselineState.veggieOilSalt,
      },
      selections,
    };
  });

  const payload = {
    schemaVersion: 'jinjin-ai-state-v1',
    profile: {
      gender: profile.gender,
      age: profile.age,
      heightCm: profile.heightCm,
      weightKg: profile.weightKg,
      activity: profile.activity,
      goal: profile.goal,
      goutAlert: !!profile.goutAlert,
      proteinTargetOverride:
        profile.proteinTargetOverride != null && Number(profile.proteinTargetOverride) > 0
          ? Math.round(Number(profile.proteinTargetOverride))
          : null,
      proteinTarget: targets.proteinTarget,
    },
    days: compactDays,
  };

  if (usedCustomIds.size > 0 && Array.isArray(customFoods)) {
    const referencedCustom = customFoods.filter((cf) => usedCustomIds.has(cf.id));
    if (referencedCustom.length > 0) {
      payload.customFoods = referencedCustom;
    }
  }

  const line1 = `【斤斤有味 · 当前方案】共 ${days.length} 天 · 每日蛋白目标 ${targets.proteinTarget}g（达标区间 ${targets.proteinMin}–${targets.proteinMax}g）`;
  const line2 = daySummaries.join(' | ');
  return `${line1}\n${line2}\n\`\`\`json\n${JSON.stringify(payload)}\n\`\`\``;
}
