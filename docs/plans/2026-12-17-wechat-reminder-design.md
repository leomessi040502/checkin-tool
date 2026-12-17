# 微信每日提醒（PushPlus）设计（2026-12-17）

## 背景

站点的推送骨架早已写完但一直没通电：`src/reminder.js` 实现了「算今天谁还没打卡 + 生成文案 + 推送」，`src/worker.js` 挂了 cron 与手动测试接口，`wrangler.toml` 已配 `0 13 * * *`（UTC）= 每天北京 21:00。缺的是：

1. `SUPABASE_SERVICE_ROLE_KEY` 等 Secret 未确认是否配置
2. 用户无法自助获取并登记自己的 PushPlus token，只能由开发者手动维护 `PUSHPLUS_TOKENS` 的 JSON
3. token 无存放位置，也没有任何 UI

本次目标：让「每天 21:00，微信收到一条『今天还有 N 项没打卡』」这条链路真正跑通，并让用户自己管理自己的 token。

## 已确认的决策

1. **只做 PushPlus 通道**，不做小程序（小程序订阅消息为一次性授权，无法支撑「每天自动提醒」）
2. **固定 21:00、每天一次**，不做每人自定义时间（否则 cron 需改为高频扫描 + 时间字段筛选）
3. **token 站内自助填**，不把 token 写进 Cloudflare Secret 的 JSON 映射
4. **另建 `user_reminders` 表存 token**，不加到 `profiles`（见下条安全依据）
5. **提供「发一条测试提醒」**，填完即可验证 token 是否正确
6. 不设「提醒开关」字段：清空 token 即为关闭

## 现状代码依据

- `001_init.sql:22` `profiles_select_all ... USING (true)`：所有登录用户可读全部 profile 行 → **token 若放 profiles，会被对方用 anon key 直接查出**，因此必须独立建表
- `src/reminder.js:46-78` `buildReminders()`：并行查 profiles / categories / checkins，返回「有遗漏的人」
- `src/reminder.js:137-149` `resolveToken(env, username)`：从 `env.PUSHPLUS_TOKENS` 解析 JSON 映射
- `src/reminder.js:155-201` `runDailyReminder(env)`：缺变量时返回 `missing`；按人循环推送
- `src/worker.js:71-79` `/api/push/test`：需 `PUSH_TEST_KEY`，跑全员
- `src/worker.js:101-104` `scheduled()`：`ctx.waitUntil(runDailyReminder(env))`
- `src/worker.js:22-63` `proxyToSupabase()`：透传 `apikey` / `authorization`，仅允许 `/auth/v1/`、`/rest/v1/`
- `src/pages/ProfilePage.jsx:259-280` 「账号设置」卡片：现有「修改用户名」「修改密码」两条入口的样式与交互范式
- `007_account_deletion.sql`：删账号时按 `profiles` 级联清理各业务表

## 详细设计

### 1. 数据层：`user_reminders`

新迁移 `supabase/migrations/013_user_reminders.sql`：

```sql
CREATE TABLE IF NOT EXISTS public.user_reminders (
  user_id    uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  push_token text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_reminders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_reminders_own" ON public.user_reminders;
CREATE POLICY "user_reminders_own" ON public.user_reminders
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());
```

- `ON DELETE CASCADE` 挂 profiles：注销账号时 token 自动清除，无需改 007
- RLS 为「仅本人」：对方即使拿 anon key 也读不到
- 服务端（cron）用 `service_role` 读，绕过 RLS

### 2. Worker：token 改为从库读

`buildReminders()` 增加一次 `user_reminders?select=user_id,push_token` 查询，构造 `Map<userId, token>`，随返回项一并带出（不返回给前端，仅服务端内部用）。

`runDailyReminder()`：

- 有 token → 正常推送，结果记 `{ username, ok, status, raw }`
- 无 token → 记 `{ username, skipped: '未开启提醒' }`，不计为失败
- `env.PUSHPLUS_TOKENS` 保留为兜底（全局单 token 或 JSON 映射），仅当库中无记录时生效

`resolveToken()` 签名由 `(env, username)` 改为 `(env, userId, username)`，先查库、再查 env。

### 3. Worker 新增 `POST /api/push/test-me`

用途：用户填完 token 点「发一条测试提醒」，立刻知道自己填对没有。

流程：

1. 校验 `Authorization` 头存在，否则 401
2. 用**调用方自带的** `apikey` + `authorization` 请求 `${env.SUPABASE_URL}/rest/v1/user_reminders?select=push_token`——RLS 保证只返回本人一行，**不需要 service_role**
3. 无记录 → 返回 `{ ok:false, error:'尚未保存 token' }`
4. 有记录 → 用 `buildMessage()` 生成一条**样式一致**的测试文案（标题加「【测试】」前缀），调 `pushPlus()`
5. 返回 `{ ok, status, raw }`

该接口不落任何新表，不引入额外 Secret。

### 4. 前端：「我的」页加「微信提醒」

在 `ProfilePage.jsx` 的「账号设置」卡片内，与「修改用户名」并列增加一条入口：

| 状态 | 右侧显示 |
|---|---|
| 未配置 | `未开启 ›`（`text-ink-400`） |
| 已配置 | `已开启`（`text-success-*`）+ 按钮进入弹窗 |

弹窗内容：

- 标题「微信提醒」
- 三步说明：① 微信扫码关注「PushPlus 推送加」公众号；② 在公众号里复制它给你的 token；③ 粘贴到下面保存
- 输入框：`placeholder="粘贴 token"`，`maxLength` 128
- 已配置时输入框预填脱敏值？不预填，留空 + 提示「已保存，留空则不修改」
- 按钮：`保存`（upsert）、`发一条测试提醒`（调 test-me）、`关闭提醒`（删除行，二次确认）
- 所有请求复用 `withTimeoutToast`，错误按现有风格给中文提示

读写实现：`supabase.from('user_reminders').upsert({ user_id: user.id, push_token, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })`；关闭用 `delete().eq('user_id', user.id)`。

### 5. 文案

沿用 `buildMessage()` 现有格式（「今日还有 N 项没打卡 / 分类清单 / 已完成 x/y / 去补上 → 链接」），仅测试消息标题加「【测试】」前缀以便区分。

## 部署与验收

| 步骤 | 执行方 |
|---|---|
| 在 Supabase SQL Editor 执行 `013_user_reminders.sql` | 用户 |
| 在 Cloudflare Dashboard 配 `SUPABASE_SERVICE_ROLE_KEY` Secret | 用户 |
| 改代码 → cp 同步 Trae 副本 → lint/build → push | AI |
| 抓线上 bundle 核对新字符串 + 连续复抓 3 次 | AI |
| 网页里填 token → 点「发一条测试提醒」→ 微信收到 | 用户（唯一验收标准） |
| 当晚 21:00 收到正式提醒 | 用户 |

## 明确不做

- 不做微信小程序
- 不做每人自定义提醒时间
- 不做提醒开关字段（清 token 即关闭）
- 不改 `profiles` 表结构
- 不改 `PUSH_CHANNEL` 默认值（仍为 `pushplus`），企业微信通道保留但本次不验证
