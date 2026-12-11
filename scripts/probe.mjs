const BASE = 'https://api-drive.mypikpak.com';
const H = { 'content-type': 'application/json', 'user-agent': 'PikPakWeb', authorization: 'Bearer bogus-token' };
async function hit(label, path, body) {
  const r = await fetch(BASE + path, { method: 'POST', headers: H, body: JSON.stringify(body) });
  const t = await r.text();
  let j = null; try { j = JSON.parse(t); } catch {}
  const ok = j && j.error === 'unauthenticated';
  console.log((ok ? 'OK  ' : 'BAD ') + label.padEnd(34), r.status, '|', j ? (j.error_description || j.error || '').slice(0, 70) : t.slice(0, 70));
}
for (const [label, body] of [
  ['to:{parent_id:x}', { ids: ['x'], to: { parent_id: 'x' } }],
  ['to:{id:x}', { ids: ['x'], to: { id: 'x' } }],
  ['to:{}', { ids: ['x'], to: {} }],
  ['to_parent_id:x (旧)', { ids: ['x'], to_parent_id: 'x' }],
]) {
  await hit('copy ' + label, '/drive/v1/files:batchCopy', body);
}
