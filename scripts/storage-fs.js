import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PROFILE, DEFAULT_BASELINE_STATE } from './engine.js';

const skill = fs.realpathSync(fileURLToPath(new URL('../', import.meta.url)));
export const dataHome = path.resolve(process.env.JINJIN_DATA_DIR || path.join(os.homedir(), '.jinjin-youwei'));
export const defaultProfilePath = path.join(dataHome, 'profile.json');

export function externalPath(file) {
  const dest = path.resolve(file);
  let parent = dest;
  while (!fs.existsSync(parent)) parent = path.dirname(parent);
  const real = fs.realpathSync(parent);
  if (real === skill || real.startsWith(skill + path.sep) || dest.startsWith(skill + path.sep)) {
    throw new Error('用户档案、历史方案与交付文件必须位于 Skill 目录之外');
  }
  return dest;
}

export function writePrivate(file, text) {
  const dest = externalPath(file);
  fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
  const tmp = `${dest}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, dest);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function list(values) {
  if (!Array.isArray(values) || values.some(v => typeof v !== 'string' || !v.trim())) throw new Error('渠道与忌口必须是非空字符串列表');
  return [...new Set(values.map(v => v.trim()))];
}

export function basicsOf(raw) {
  const basics = Object.fromEntries(Object.entries(DEFAULT_PROFILE).map(([k, value]) => [k, raw[k] === undefined ? value : raw[k]]));
  const positive = n => Number.isFinite(n) && n > 0;
  if (![basics.age, basics.heightCm, basics.weightKg, basics.activity].every(positive) ||
      !['male', 'female'].includes(basics.gender) || !['maintain', 'cut', 'bulk'].includes(basics.goal) ||
      typeof basics.goutAlert !== 'boolean' || (basics.proteinTargetOverride != null && !positive(basics.proteinTargetOverride))) {
    throw new Error('个人基础信息格式不正确');
  }
  return basics;
}

function normalize(raw) {
  const prefs = raw.preferences ?? {};
  const restrictions = raw.restrictions ?? {};
  const dailyBudget = prefs.dailyBudget ?? null;
  if (dailyBudget !== null && (!Number.isFinite(dailyBudget) || dailyBudget < 0)) throw new Error('预算应为非负金额');
  return {
    schemaVersion: 1, updatedAt: raw.updatedAt ?? null,
    basics: basicsOf(raw.basics ?? raw.profile ?? raw),
    restrictions: { allergies: list(restrictions.allergies ?? []), dislikes: list(restrictions.dislikes ?? prefs.avoid ?? []) },
    preferences: {
      channels: list(prefs.channels ?? ['山姆', '盒马', '小象超市', '菜场/日常基础']),
      prepStyle: prefs.prepStyle ?? 'quick', dailyBudget, notes: prefs.notes ?? '',
      ...(prefs.defaultBaseline && { defaultBaseline: { ...DEFAULT_BASELINE_STATE, ...prefs.defaultBaseline } }),
    },
  };
}

export function loadUserProfile(file = defaultProfilePath) {
  const path = externalPath(file);
  const exists = fs.existsSync(path);
  const raw = exists ? JSON.parse(fs.readFileSync(path, 'utf8')) : {};
  return { path, exists, ...normalize(raw) };
}

export function saveUserProfile(file, { profilePatch = {}, preferencesPatch = {}, restrictionsPatch = {}, reset = false }) {
  const current = reset ? normalize({}) : loadUserProfile(file);
  const next = normalize({
    updatedAt: new Date().toLocaleDateString('sv-SE'),
    basics: { ...current.basics, ...profilePatch },
    restrictions: { ...current.restrictions, ...restrictionsPatch },
    preferences: { ...current.preferences, ...preferencesPatch,
      ...(preferencesPatch.defaultBaseline && { defaultBaseline: { ...current.preferences.defaultBaseline, ...preferencesPatch.defaultBaseline } }),
    },
  });
  writePrivate(file, JSON.stringify(next, null, 2));
  return { path: path.resolve(file), exists: true, ...next };
}

export function savePlan(plan, file = defaultProfilePath) {
  const dest = path.join(path.dirname(file), 'plans', `${new Date().toLocaleDateString('sv-SE')}-${randomUUID()}.json`);
  writePrivate(dest, JSON.stringify(plan, null, 2));
  return dest;
}
