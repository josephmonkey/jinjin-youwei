import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { injectPayload } from './payload.mjs';
import { createDayPlan } from './workspace.js';
import { savePlan, writePrivate } from './storage-fs.js';

export function deliver(result, outPath, token, profilePath) {
  if (result.illegalEntries.length) throw new Error('方案未通过校验');
  const template = fs.readFileSync(new URL('../templates/workspace.html', import.meta.url), 'utf8');
  const { profile, customFoods, planSummary, normalizedDays, data } = result;
  const days = normalizedDays.map(day => createDayPlan(day));
  const workspace = { days, activeDayId: days[0].id, sourcePlanId: null, isDirty: false };
  const planToken = token?.trim() || randomUUID();
  const generatedAt = new Date().toISOString();
  const metadata = { profile, customFoods, planSummary, generatedAt, planToken };
  const html = injectPayload(template, { ...data, ...metadata, workspace });
  writePrivate(outPath, html);
  const planPath = savePlan({ ...metadata, restrictions: result.restrictions, days: normalizedDays }, profilePath);
  return { ok: true, outPath, planToken, planPath, sizeKB: Math.round(Buffer.byteLength(html) / 1024),
    allDaysPassed: result.allDaysPassed, summary: result.summary, unreliableEntries: result.unreliableEntries,
    consecutiveRepeats: result.consecutiveRepeats };
}
