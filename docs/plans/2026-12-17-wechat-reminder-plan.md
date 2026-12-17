# 微信每日提醒（PushPlus）实施计划

> **设计文档：** `docs/plans/2026-12-17-wechat-reminder-design.md`

**Goal:** 让「每天 21:00，微信收到『今天还有 N 项没打卡』」跑通，用户可在「我的」页自助登记 PushPlus token 并一键测试。

**Architecture:** token 存独立的 `user_reminders` 表（RLS 仅本人可读写），cron 用 `service_role` 读全体 token 推送；前端用自己会话的 access_token 调 `/api/push/test-me`，Worker 透传给 PostgREST 由 RLS 保证只读到自己一行，不需要额外 Secret。

**Tech Stack:** React 19 + Vite 8 + Supabase PostgREST/RLS + Cloudflare Workers（cron + fetch handler）+ PushPlus HTTP API。

**仓库纪律：** 所有代码改动只改真仓库 `D:\桌面\AI工具\check-in tool-v1\checkin-tool`；lint/build 在 Trae 副本 `D:\trae-cn\builder文件夹\12_打卡工具项目\checkin-tool` 执行，靠单文件 cp 同步。测试脚本放在 `12_打卡工具项目\` 根层。

---

## Task 1: 数据库迁移 013

**Files:**
- Create: `supabase/migrations/013_user_reminders.sql`

**Step 1: 写迁移文件**

```sql
-- 013: 微信提醒 token（每用户一条，RLS 仅本人可读写）
--
-- 为什么不加在 profiles 上：profiles 的 SELECT 策略是 USING (true)，
-- 所有登录用户能读全部行；token 放那里会被对方用 anon key 直接查出，
-- 进而可向你的微信推送任意内容。故独立建表并单独收紧策略。

CREATE TABLE IF NOT EXISTS public.user_reminders (
  user_id    uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  push_token text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_reminders ENABLE ROW LEVEL SECURITY;

-- 仅本人：读、写、删都限定 user_id = auth.uid()
DROP POLICY IF EXISTS "user_reminders_own" ON public.user_reminders;
CREATE POLICY "user_reminders_own" ON public.user_reminders
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());
```

**Step 2: 让用户在 Supabase SQL Editor 执行**

把上面**全文**粘贴给用户（不要只给文件名），执行后要求回贴结果。预期输出：`Success. No rows returned`。

**Step 3: 验证表已建好**

让用户在 SQL Editor 执行：

```sql
select column_name, data_type from information_schema.columns
where table_name = 'user_reminders' order by ordinal_position;
```

预期返回 3 行：`user_id / uuid`、`push_token / text`、`updated_at / timestamp with time zone`。

**Step 4: Commit**

```bash
git add supabase/migrations/013_user_reminders.sql
git commit -m "feat(db): 新增 user_reminders 表存放微信提醒 token"
```

---

## Task 2: 导出 anon key 供前端调用测试接口

**Files:**
- Modify: `src/lib/supabase.js:24`

**Step 1: 改导出**

把

```js
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY
```

改为

```js
export const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY
```

其余代码不动。anon key 本就随 bundle 下发、受 RLS 保护，导出不引入新风险。

**Step 2: Commit**

```bash
git add src/lib/supabase.js
git commit -m "feat: 导出 supabaseAnonKey 供提醒测试接口使用"
```

---

## Task 3: reminder.js —— token 改为从库读（含测试）

**Files:**
- Modify: `src/reminder.js:46-78`（buildReminders）、`src/reminder.js:137-149`（resolveToken）、`src/reminder.js:191-197`（runDailyReminder 取 token 段）
- Test: `d:\trae-cn\builder文件夹\12_打卡工具项目\_test_reminder_1217.mjs`

**Step 1: 先写失败的测试**

新建 `_test_reminder_1217.mjs`：

```js
import assert from 'node:assert/strict'
import { resolveToken, buildMessage, beijingTodayStr } from './checkin-tool/src/reminder.js'

// 1. 库里登记的 token 优先于 env
assert.equal(
  resolveToken({ PUSHPLUS_TOKENS: '{"小明":"env-token"}' }, { username: '小明', pushToken: 'db-token' }),
  'db-token',
)
// 2. 库里没有则回退 env 的 JSON 映射
assert.equal(
  resolveToken({ PUSHPLUS_TOKENS: '{"小明":"env-token"}' }, { username: '小明', pushToken: null }),
  'env-token',
)
// 3. 映射里没有该用户但有 * 通配
assert.equal(resolveToken({ PUSHPLUS_TOKENS: '{"*":"wild"}' }, { username: '小红' }), 'wild')
// 4. 单个 token 字符串：所有人共用
assert.equal(resolveToken({ PUSHPLUS_TOKENS: 'single-token' }, { username: '小红' }), 'single-token')
// 5. 都没有 → null
assert.equal(resolveToken({}, { username: '小红' }), null)
// 6. JSON 损坏 → null，不抛错
assert.equal(resolveToken({ PUSHPLUS_TOKENS: '{bad json' }, { username: '小红' }), null)

// 7. 文案字段齐全
const msg = buildMessage(
  { username: '小明', pending: [{ icon: '📚', name: '阅读' }], doneCount: 1, total: 2 },
  'https://check-intool.online',
)
assert.ok(msg.title.includes('1 项'), '标题应含未打卡项数')
assert.ok(msg.content.includes('小明'), '正文应含用户名')
assert.ok(msg.content.includes('📚 阅读'), '正文应含未打卡分类')
assert.ok(msg.content.includes('已完成 1/2'), '正文应含完成进度')
assert.ok(msg.content.includes('https://check-intool.online'), '正文应含站点链接')

// 8. 北京时区日期
assert.equal(beijingTodayStr(new Date('2026-12-17T13:00:00Z')), '2026-12-17')
assert.equal(beijingTodayStr(new Date('2026-12-17T16:00:00Z')), '2026-12-18')

console.log('reminder tests passed')
```

**Step 2: 运行，确认失败**

```bash
node "d:/trae-cn/builder文件夹/12_打卡工具项目/_test_reminder_1217.mjs"
```

预期：第 1 条断言失败（当前 `resolveToken(env, username)` 传入对象时 `map[object]` 拿不到值，返回 `null`）。

**Step 3: 改 `resolveToken`**

替换 `src/reminder.js` 第 131-149 行整段注释 + 函数：

```js
/**
 * 解析某个用户对应的 PushPlus token
 * 优先级：
 *   1. 本人登记在 user_reminders 表里的 token（item.pushToken）
 *   2. env.PUSHPLUS_TOKENS 兜底：
 *      - JSON 映射 {"用户名":"token"}（支持 "*" 通配）
 *      - 或单个 token 字符串，所有人共用
 */
export function resolveToken(env, item) {
  if (item?.pushToken) return item.pushToken
  const raw = (env.PUSHPLUS_TOKENS || '').trim()
  if (!raw) return null
  if (raw.startsWith('{')) {
    try {
      const map = JSON.parse(raw)
      return map[item?.username] || map['*'] || null
    } catch {
      return null
    }
  }
  return raw
}
```

**Step 4: 新增取 token 映射的私有函数**

在 `buildReminders` 之前插入：

```js
/**
 * 取 userId → push_token 映射
 * 迁移 013 未执行时表不存在，这里降级为空集，避免整条定时任务失败
 */
async function fetchReminderTokens(env) {
  try {
    const rows = await sbGet(env, 'user_reminders?select=user_id,push_token')
    const map = {}
    rows.forEach((r) => {
      if (r.push_token) map[r.user_id] = r.push_token
    })
    return map
  } catch {
    return {}
  }
}
```

**Step 5: 改 `buildReminders`**

把第 49-53 行的 `Promise.all` 改为四项并行，并在 map 结果里带出 `pushToken`：

```js
  const [profiles, categories, checkins, tokenByUser] = await Promise.all([
    sbGet(env, 'profiles?select=id,username'),
    sbGet(env, 'categories?select=id,name,icon,user_id&order=created_at'),
    sbGet(env, `checkins?select=user_id,category_id&checkin_date=eq.${today}`),
    fetchReminderTokens(env),
  ])
```

返回值增加一个字段（第 68-73 行附近）：

```js
      return {
        userId: p.id,
        username: p.username,
        pending,
        doneCount: done.size,
        total: cats.length,
        pushToken: tokenByUser[p.id] || null,
      }
```

**Step 6: 改 `runDailyReminder` 的取 token 段**

把

```js
    const token = resolveToken(env, item.username)
    if (!token) {
      results.push({ username: item.username, channel, ok: false, error: '没找到对应的 PushPlus token' })
      continue
    }
```

改为

```js
    const token = resolveToken(env, item)
    if (!token) {
      // 没开提醒是正常状态，不算失败，避免日志噪音
      results.push({ username: item.username, channel, skipped: '未开启微信提醒' })
      continue
    }
```

同时把 `pushPlus` 函数加上 `export`（第 96 行）：

```js
export async function pushPlus(token, title, content) {
```

**Step 7: 重跑测试，确认通过**

```bash
node "d:/trae-cn/builder文件夹/12_打卡工具项目/_test_reminder_1217.mjs"
```

预期输出：`reminder tests passed`

**Step 8: Commit**

```bash
git add src/reminder.js
git commit -m "feat: 提醒 token 改为从 user_reminders 表读取"
```

---

## Task 4: Worker 新增 `POST /api/push/test-me`

**Files:**
- Modify: `src/worker.js:1`（import）、`src/worker.js:65-79`（新增分支与处理函数）

**Step 1: 改 import 并加 JSON 助手**

第 1 行改为：

```js
import { runDailyReminder, pushPlus } from './reminder.js'
```

在 `proxyToSupabase` 之后、`export default` 之前插入：

```js
function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

/**
 * 用户自助测试提醒：用调用方自己的登录凭证去查自己的 token。
 * 不依赖 service_role —— PostgREST 的 RLS 保证只返回本人那一行。
 */
async function handleTestMe(request, env) {
  const auth = request.headers.get('authorization')
  const apikey = request.headers.get('apikey')
  if (!auth || !apikey) return jsonResponse({ ok: false, error: 'unauthorized' }, 401)

  let token = null
  try {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/user_reminders?select=push_token&limit=1`, {
      headers: { apikey, authorization: auth, accept: 'application/json' },
    })
    if (!res.ok) {
      return jsonResponse({ ok: false, error: `读取提醒配置失败（${res.status}）` }, 502)
    }
    const rows = await res.json()
    token = rows?.[0]?.push_token || null
  } catch (err) {
    return jsonResponse({ ok: false, error: `读取提醒配置失败：${String(err?.message || err)}` }, 502)
  }

  if (!token) return jsonResponse({ ok: false, error: '尚未保存 token' }, 400)

  const siteUrl = env.SITE_URL || 'https://check-intool.online'
  const content = [
    '这是一条测试提醒。',
    '',
    '收到这条消息说明微信提醒已经配置成功，每天 21:00 会自动推送当天的打卡情况。',
    '',
    `去打卡 → ${siteUrl}`,
  ].join('\n')

  const r = await pushPlus(token, '【测试】打卡提醒已开通', content)
  return jsonResponse({ ok: r.ok, status: r.status, raw: r.raw })
}
```

**Step 2: 挂路由**

在 `fetch` 里 `/api/push/test` 分支之后、`/api/supabase` 分支之前插入：

```js
    // 用户自助测试提醒：只推给自己，路由必须在静态资源/SPA 回退之前
    if (url.pathname === '/api/push/test-me') {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })
      return handleTestMe(request, env)
    }
```

**Step 3: Commit**

```bash
git add src/worker.js
git commit -m "feat(worker): 新增 /api/push/test-me 自助测试接口"
```

---

## Task 5: 「我的」页加「微信提醒」入口与弹窗

**Files:**
- Modify: `src/pages/ProfilePage.jsx`（import、state、fetch、handler、设置区入口、弹窗）

**Step 1: 补 import**

第 5 行后加：

```js
import { showToast } from '../components/Toast'
import { supabaseAnonKey } from '../lib/supabase'
```

（`supabase` 已在第 4 行导入，本步只加两行。）

**Step 2: 加状态**

在「注销账号状态」之后插入：

```js
  // 微信提醒状态
  const [reminderToken, setReminderToken] = useState(null)
  const [showReminderModal, setShowReminderModal] = useState(false)
  const [tokenInput, setTokenInput] = useState('')
  const [reminderError, setReminderError] = useState('')
  const [savingReminder, setSavingReminder] = useState(false)
  const [testingReminder, setTestingReminder] = useState(false)
```

**Step 3: 加查询函数**

在 `fetchProfile` 之后插入：

```js
  /** 查询是否已登记微信提醒 token */
  const fetchReminder = useCallback(async () => {
    if (!user) return
    try {
      const { data } = await withTimeoutToast(supabase
        .from('user_reminders')
        .select('push_token')
        .eq('user_id', user.id)
        .maybeSingle())
      setReminderToken(data?.push_token || null)
    } catch {
      // 迁移 013 未执行时按未开启处理
    }
  }, [user])
```

**Step 4: 并入首屏加载**

把

```js
      await Promise.all([fetchStats(), fetchProfile()])
```

改为

```js
      await Promise.all([fetchStats(), fetchProfile(), fetchReminder()])
```

并把 `useEffect` 依赖数组改为 `[fetchStats, fetchProfile, fetchReminder]`。

**Step 5: 加三个 handler**

在 `handleDeleteAccount` 之后插入：

```js
  /** 保存 token */
  const handleSaveReminder = async () => {
    setReminderError('')
    const token = tokenInput.trim()
    if (!token) {
      setReminderError('请先粘贴 token')
      return
    }
    if (token.length > 128) {
      setReminderError('token 长度异常，请重新复制')
      return
    }

    setSavingReminder(true)
    try {
      const { error } = await withTimeoutToast(supabase
        .from('user_reminders')
        .upsert(
          { user_id: user.id, push_token: token, updated_at: new Date().toISOString() },
          { onConflict: 'user_id' },
        ))
      if (error) throw error
      setReminderToken(token)
      setTokenInput('')
      showToast('已保存，可点「发一条测试提醒」验证', 'success')
    } catch {
      setReminderError('保存失败，请重试')
    } finally {
      setSavingReminder(false)
    }
  }

  /** 发一条测试提醒（只推给自己） */
  const handleTestReminder = async () => {
    setReminderError('')
    setTestingReminder(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session?.access_token) throw new Error('NO_SESSION')

      const res = await fetch('/api/push/test-me', {
        method: 'POST',
        headers: {
          apikey: supabaseAnonKey,
          authorization: `Bearer ${session.access_token}`,
        },
      })
      const text = await res.text()
      let json = null
      try {
        json = JSON.parse(text)
      } catch {
        // 本地 dev 没有该接口（由 Worker 提供）
        setReminderError('测试接口仅线上可用')
        return
      }
      if (json.ok) showToast('已发送，请查看微信', 'success')
      else setReminderError(json.error || '发送失败，请检查 token')
    } catch {
      setReminderError('发送失败，请重试')
    } finally {
      setTestingReminder(false)
    }
  }

  /** 关闭提醒（删除 token） */
  const handleDisableReminder = async () => {
    setReminderError('')
    setSavingReminder(true)
    try {
      const { error } = await withTimeoutToast(supabase
        .from('user_reminders')
        .delete()
        .eq('user_id', user.id))
      if (error) throw error
      setReminderToken(null)
      setShowReminderModal(false)
      showToast('已关闭微信提醒', 'success')
    } catch {
      setReminderError('关闭失败，请重试')
    } finally {
      setSavingReminder(false)
    }
  }
```

**Step 6: 设置区加入口**

在「账号设置」卡片里「修改密码」按钮之后（第 278 行 `</button>` 后）插入：

```jsx
          <button
            type="button"
            onClick={() => { setTokenInput(''); setReminderError(''); setShowReminderModal(true) }}
            className="flex w-full items-center justify-between rounded-lg border border-primary-200 bg-white px-3 py-3 text-sm text-ink-600 transition-colors hover:bg-primary-50"
          >
            <span>微信提醒</span>
            <span className={reminderToken ? 'text-xs text-success-600' : 'text-ink-400'}>
              {reminderToken ? '已开启' : '未开启 ›'}
            </span>
          </button>
```

**Step 7: 加弹窗**

在「注销账号确认弹窗」之前插入：

```jsx
      {/* 微信提醒弹窗 */}
      {showReminderModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-6"
          onClick={() => !savingReminder && setShowReminderModal(false)}
        >
          <div
            className="w-full max-w-xs rounded-2xl bg-white p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="mb-2 text-center text-base font-bold text-ink-900">微信提醒</h3>
            <p className="mb-3 text-center text-xs text-ink-400">
              开通后每天 21:00 会推送当天还没打卡的项目
            </p>

            <ol className="mb-3 space-y-1 rounded-lg bg-primary-50 px-3 py-2.5 text-xs text-ink-600">
              <li>1. 微信搜索并关注「PushPlus 推送加」公众号</li>
              <li>2. 在公众号里复制它给你的 token</li>
              <li>3. 粘贴到下面保存，再点「发一条测试提醒」</li>
            </ol>

            <input
              type="text"
              value={tokenInput}
              onChange={(e) => { setTokenInput(e.target.value); setReminderError('') }}
              maxLength={128}
              placeholder={reminderToken ? '已保存，留空则不修改' : '粘贴 token'}
              className="w-full rounded-lg border border-primary-200 px-3 py-2.5 text-sm outline-none focus:border-primary-500"
            />

            {reminderError && (
              <p className="mt-2 text-xs text-red-500">{reminderError}</p>
            )}

            <div className="mt-3 flex gap-3">
              <button
                type="button"
                onClick={() => setShowReminderModal(false)}
                disabled={savingReminder}
                className="flex-1 rounded-lg border border-primary-200 bg-white py-2.5 text-sm font-medium text-ink-600 transition-colors hover:bg-primary-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSaveReminder}
                disabled={savingReminder}
                className={`flex-1 rounded-lg py-2.5 text-sm font-medium text-white transition-colors ${
                  savingReminder ? 'cursor-not-allowed bg-primary-300' : 'bg-primary-500 hover:bg-primary-600'
                }`}
              >
                {savingReminder ? '保存中…' : '保存'}
              </button>
            </div>

            <button
              type="button"
              onClick={handleTestReminder}
              disabled={testingReminder || !reminderToken}
              className={`mt-2 w-full rounded-lg border py-2.5 text-sm font-medium transition-colors ${
                testingReminder || !reminderToken
                  ? 'cursor-not-allowed border-primary-200 text-ink-400'
                  : 'border-primary-300 text-primary-700 hover:bg-primary-50'
              }`}
            >
              {testingReminder ? '发送中…' : '发一条测试提醒'}
            </button>

            {reminderToken && (
              <button
                type="button"
                onClick={handleDisableReminder}
                disabled={savingReminder}
                className="mt-3 w-full text-center text-xs text-ink-400 underline transition-colors hover:text-red-500"
              >
                关闭提醒
              </button>
            )}
          </div>
        </div>
      )}
```

**Step 8: Commit**

```bash
git add src/pages/ProfilePage.jsx
git commit -m "feat(profile): 新增微信提醒设置入口与测试按钮"
```

---

## Task 6: 同步副本 + lint + build

**Step 1: 单文件同步到 Trae 副本**

```bash
cp "D:/桌面/AI工具/check-in tool-v1/checkin-tool/src/reminder.js" "D:/trae-cn/builder文件夹/12_打卡工具项目/checkin-tool/src/reminder.js"
cp "D:/桌面/AI工具/check-in tool-v1/checkin-tool/src/worker.js" "D:/trae-cn/builder文件夹/12_打卡工具项目/checkin-tool/src/worker.js"
cp "D:/桌面/AI工具/check-in tool-v1/checkin-tool/src/lib/supabase.js" "D:/trae-cn/builder文件夹/12_打卡工具项目/checkin-tool/src/lib/supabase.js"
cp "D:/桌面/AI工具/check-in tool-v1/checkin-tool/src/pages/ProfilePage.jsx" "D:/trae-cn/builder文件夹/12_打卡工具项目/checkin-tool/src/pages/ProfilePage.jsx"
```

**Step 2: 构建前移走 .env.local（否则 hash 与线上对不上）**

```bash
mv "D:/trae-cn/builder文件夹/12_打卡工具项目/checkin-tool/.env.local" "D:/trae-cn/builder文件夹/12_打卡工具项目/.env.local.bak"
```

**Step 3: lint**

```bash
"C:/Program Files/nodejs/npm.cmd" --prefix "D:/trae-cn/builder文件夹/12_打卡工具项目/checkin-tool" run lint
```

预期：无 error（warning 可接受）。

**Step 4: build**

```bash
"C:/Program Files/nodejs/npm.cmd" --prefix "D:/trae-cn/builder文件夹/12_打卡工具项目/checkin-tool" run build
```

预期：`✓ built in ...`，无 OOM。若 OOM，先设 `ROLLDOWN_WORKER_THREADS=2`、`ROLLDOWN_MAX_BLOCKING_THREADS=2`、`RAYON_NUM_THREADS=2` 再跑。

**Step 5: 恢复 .env.local**

```bash
mv "D:/trae-cn/builder文件夹/12_打卡工具项目/.env.local.bak" "D:/trae-cn/builder文件夹/12_打卡工具项目/checkin-tool/.env.local"
```

---

## Task 7: 提交推送 + 线上验收

**Step 1: 推送到 GitHub**

```bash
git -C "D:/桌面/AI工具/check-in tool-v1/checkin-tool" push origin main
```

若失败（网络抖动），让用户用 GitHub Desktop 再点一次 Push origin。

**Step 2: 等 Actions 成功**

确认 GitHub Actions 的 deploy 跑完且为绿。注意：**success ≠ 线上正确**。

**Step 3: 抓线上 bundle 核对新字符串**

```bash
node "d:/trae-cn/builder文件夹/12_打卡工具项目/_status_1209.mjs"
```

预期：入口 `index-*.js` 非空壳（含 `sb_publishable_`、`createRoot`），并出现新 chunk。

**Step 4: 核对本次新增字符串真的进了线上产物**

用新的 `.mjs` 脚本抓 profile 页 chunk 与主 chunk，grep 以下 6 个字符串，要求 **6/6 命中**：

1. `微信提醒`
2. `PushPlus 推送加`
3. `发一条测试提醒`
4. `test-me`
5. `user_reminders`
6. `关闭提醒`

**Step 5: 连续复抓 3 次确认稳定**

三次抓到的 entry hash 必须一致，且上述 6 项始终命中。若某次返回旧 hash，等 10 秒重抓，仍不一致则判定部署未生效。

---

## Task 8: 用户手工验收（唯一验收标准）

**Step 1: 配 Secret（用户操作，需给逐字点击步骤）**

Cloudflare Dashboard → Workers & Pages → `checkin-tool` → Settings → Variables and Secrets → Add：

| Name | Value | 类型 |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase Dashboard → Settings → API → `service_role` key | Secret |

可选（调试用）：`PUSH_TEST_KEY`（任意随机串）。

保存后**必须重新部署一次**（Settings 改 Secret 后 Worker 需重新加载），或直接在 CF 控制台点 Deploy 的最新版本 Retry。

**Step 2: 用户登记 token**

1. 微信搜「PushPlus 推送加」→ 关注 → 复制 token
2. 打开 https://check-intool.online → 我的 → 微信提醒 → 粘贴 → 保存
3. 点「发一条测试提醒」→ 微信应在数秒内收到「【测试】打卡提醒已开通」

**Step 3: 当晚 21:00 自然推送**

若当天已全部打完卡，不会推送（设计如此）；可留一个分类不打来验证。

失败排查顺序：
1. 测试按钮报「尚未保存 token」→ 保存没成功，查 RLS
2. 测试按钮报「读取提醒配置失败（404）」→ 迁移 013 没执行
3. 测试返回 `ok:false` + `raw` → PushPlus 侧问题（token 错/额度用尽），看 raw 原文
4. 测试通过但 21:00 没收到 → 查 `SUPABASE_SERVICE_ROLE_KEY` 是否配了、cron 是否还在（`wrangler.toml`）

---

## 回滚方案

- 代码回滚：`git revert` 对应 commit 后推送
- 数据回滚：`drop table public.user_reminders;`（不影响其他表）
- 功能关闭：用户清空 token 即不再推送，无需改代码

## 明确不做

- 不做微信小程序
- 不做每人自定义提醒时间
- 不加提醒开关字段
- 不改 `profiles` 表结构
- 不改 `PUSH_CHANNEL` 默认值
