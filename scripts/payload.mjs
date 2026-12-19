export function injectPayload(template, payload) {
  const slot = '__JINJIN_PAYLOAD__';
  if (template.split(slot).length !== 2) throw new Error('模板必须包含唯一的 JSON 数据槽');
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  return template.replace(slot, () => safeJson);
}
