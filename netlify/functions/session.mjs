import { getStore } from '@netlify/blobs';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});
const validId = (s) => typeof s === 'string' && /^[a-f0-9-]{30,40}$/i.test(s);
const token = () => `${crypto.randomUUID()}${crypto.randomUUID().replaceAll('-', '')}`;
const store = () => getStore({ name: 'bamboo-case', consistency: 'strong' });

export default async (request) => {
  try {
    const origin = request.headers.get('origin');
    const host = request.headers.get('host');
    if (origin && host && new URL(origin).host !== host) return json({ error: '來源不符' }, 403);
    const db = store();

    if (request.method === 'POST') {
      const body = await request.json();
      if (body.action === 'create') {
        const id = crypto.randomUUID();
        const teacherToken = token();
        const studentToken = token();
        const meta = { id, name: String(body.name || '未命名場次').slice(0, 80), teacherToken, studentToken, createdAt: new Date().toISOString() };
        await db.set(`sessions/${id}/meta.json`, JSON.stringify(meta), { onlyIfNew: true });
        return json({ id, teacherToken, studentToken, name: meta.name });
      }
      if (body.action === 'push') {
        const { sessionId, studentToken, team, data } = body;
        if (!validId(sessionId) || !/^[A-H]$/.test(team || '') || !data || typeof data !== 'object') return json({ error: '資料格式不正確' }, 400);
        const meta = await db.get(`sessions/${sessionId}/meta.json`, { type: 'json' });
        if (!meta || meta.studentToken !== studentToken) return json({ error: '場次識別資訊不正確' }, 403);
        const groupKey = `sessions/${sessionId}/groups/${team}.json`;
        if (body.createOnly) {
          try { const result = await db.set(groupKey, JSON.stringify({ team, data, updatedAt: new Date().toISOString() }), { onlyIfNew: true }); if (!result?.modified) return json({ error: '此組別雲端已存在紀錄，為避免覆蓋，已停止初次上傳。請教師確認該組資料。' }, 409); }
          catch { return json({ error: '此組別雲端已存在紀錄或暫時無法建立，為避免覆蓋，已停止初次上傳。請教師確認該組資料。' }, 409); }
        } else {
          await db.set(groupKey, JSON.stringify({ team, data, updatedAt: new Date().toISOString() }));
        }
        return json({ ok: true });
      }
      return json({ error: '未知操作' }, 400);
    }

    if (request.method === 'GET') {
      const url = new URL(request.url);
      const sessionId = url.searchParams.get('sessionId');
      const teacherToken = request.headers.get('x-teacher-token');
      if (!validId(sessionId)) return json({ error: '場次識別碼不正確' }, 400);
      const meta = await db.get(`sessions/${sessionId}/meta.json`, { type: 'json' });
      if (!meta || meta.teacherToken !== teacherToken) return json({ error: '教師驗證失敗' }, 403);
      const listed = await db.list({ prefix: `sessions/${sessionId}/groups/` });
      const teams = {};
      for (const item of listed.blobs || []) {
        const group = await db.get(item.key, { type: 'json' });
        if (group?.team && /^[A-H]$/.test(group.team)) teams[group.team] = group.data;
      }
      return json({ teams, updatedAt: new Date().toISOString() });
    }
    return json({ error: '不支援的請求方法' }, 405);
  } catch (error) {
    return json({ error: '雲端服務暫時無法使用', detail: String(error?.message || error) }, 500);
  }
};
