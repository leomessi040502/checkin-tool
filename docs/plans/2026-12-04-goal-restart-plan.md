# 目标「重新开始」交互优化 实现计划

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 过期周期目标重新开始时弹窗选新截止日，避免状态弹回；已完成目标恢复前拦截弹回风险；保留待办自动复活。

**Architecture:** 提取纯函数 `getRestartBlockReason` 做防御判定并可单测；扩展现有 `DatePickerModal` 的可选文案参数；`GoalsPage` 按状态分流，过期周期目标一次 UPDATE 同时写 `status` 与 `end_date`。数据库触发器不改。

**Tech Stack:** React 19、Supabase PostgREST、PostgreSQL 触发器（复用 012）、Vite 8、oxlint；无单测框架，纯函数用 node 脚本验证。

**设计文档:** `docs/plans/2026-12-04-goal-restart-design.md`

**⚠️ 本任务不需要数据库迁移，不需要用户执行 SQL。**

---

### Task 1: 提取重新开始拦截纯函数 + 测试

**Files:**
- Create: `src/utils/goalRestart.js`
- Create: `_goaltest.mjs`（工作区根目录的临时验证脚本，跟随项目 `_todotest.mjs` 惯例；不提交到真实仓库）

**Step 1: 先写测试**

创建 `C:/Users/LeoMessi/WorkBuddy/2026-09-20-14-03-06/_goaltest.mjs`：

```js
import assert from 'node:assert/strict'
import { getRestartBlockReason } from './goalRestart.mjs'

const base = { status: 'active', type: 'periodic', target_count: null, end_date: '2026-12-10' }
const today = '2026-12-04'
const cases = [
  ['无次数进行中', base, 0, null],
  ['有次数未达标', { ...base, target_count: 10 }, 7, null],
  ['有次数已达标', { ...base, target_count: 10 }, 10, '该目标累计次数已达标，请先编辑调整目标次数再重新开始'],
  ['已完成且截止日已过', { ...base, status: 'completed', end_date: '2026-12-01' }, 0, '该目标截止日已过，请先编辑调整截止日再重新开始'],
  ['已完成但截止日为今天', { ...base, status: 'completed', end_date: today }, 0, null],
  ['过期目标截止日已过（应走弹窗，不拦截）', { ...base, status: 'expired', end_date: '2026-12-01' }, 0, null],
  ['长期目标遗留过去截止日（不判过期）', { ...base, status: 'completed', type: 'lifelong', end_date: '2026-12-01' }, 0, null],
  ['次数与日期同时触发时优先提示次数', { ...base, status: 'completed', target_count: 5, end_date: '2026-12-01' }, 5, '该目标累计次数已达标，请先编辑调整目标次数再重新开始'],
]
for (const [name, goal, count, expected] of cases) {
  assert.equal(getRestartBlockReason(goal, count, today), expected, name)
  console.log('PASS', name)
}
```

将 `src/utils/goalRestart.js` 复制为工作区临时 `goalRestart.mjs` 后运行：

```bash
node "C:/Users/LeoMessi/WorkBuddy/2026-09-20-14-03-06/_goaltest.mjs"
```

预期 8 个 PASS。

**Step 2: 实现纯函数**

`src/utils/goalRestart.js`：

```js
/** 重新开始前的拦截原因；返回 null 表示允许继续 */
export function getRestartBlockReason(goal, currentCount, todayStr) {
  if (goal.target_count && currentCount >= goal.target_count) {
    return '该目标累计次数已达标，请先编辑调整目标次数再重新开始'
  }
  if (
    goal.status === 'completed' &&
    goal.type === 'periodic' &&
    goal.end_date &&
    goal.end_date < todayStr
  ) {
    return '该目标截止日已过，请先编辑调整截止日再重新开始'
  }
  return null
}
```

**Step 3: 运行测试确认通过**

```bash
node "C:/Users/LeoMessi/WorkBuddy/2026-09-20-14-03-06/_goaltest.mjs"
```

**Step 4: 提交**

```bash
git add src/utils/goalRestart.js
git commit -m "refactor: 提取目标重新开始拦截纯逻辑"
```

### Task 2: DatePickerModal 支持自定义文案

**Files:** Modify `src/components/DatePickerModal.jsx:37-47, 104-127, 224-235`

**Step 1: 修改函数签名**

```js
function DatePickerModal({
  isOpen, value, min, max, onClose, onConfirm,
  title = '选择日期',
  description = null,
  confirmText = '确定',
}) {
```

**Step 2: 修改标题区**

```jsx
<div>
  <h2 className="text-base font-bold text-ink-900">{title}</h2>
  {description && (
    <p className="mt-1 text-xs leading-relaxed text-ink-400">{description}</p>
  )}
</div>
```

**Step 3: 修改确认按钮文案**

```jsx
{confirmText}
```

**Step 4: 回归检查**

现有调用均不传新参数，默认值保持原行为。运行 lint，确认 0 错误。

**Step 5: 提交**

```bash
git add src/components/DatePickerModal.jsx
git commit -m "feat: 日期弹窗支持自定义标题/说明/确认文案"
```

### Task 3: GoalsPage 接入重新开始弹窗与防御检查

**Files:** Modify `src/pages/GoalsPage.jsx`

**Step 1: 补充 import 与状态**

```js
import { getTodayStr, getDaysRemaining, formatDateStr, formatChineseDate } from '../utils/date'
import DatePickerModal from '../components/DatePickerModal'
import { getRestartBlockReason } from '../utils/goalRestart'
```

状态区新增：

```js
const [restartTarget, setRestartTarget] = useState(null)
```

文件顶部新增默认日期函数：

```js
function getDefaultRestartDate() {
  const d = new Date()
  d.setDate(d.getDate() + 7)
  return formatDateStr(d)
}
```

**Step 2: 替换 handleRestart**

```js
const handleRestart = async (goal) => {
  if (user?.id !== goal.user_id) {
    showToast('仅创建者可操作该目标')
    return
  }
  const currentCount = progressMap[goal.id] || 0
  const blockReason = getRestartBlockReason(goal, currentCount, getTodayStr())
  if (blockReason) {
    showToast(blockReason)
    return
  }
  if (goal.status === 'expired' && goal.type === 'periodic') {
    setRestartTarget(goal)
    return
  }
  try {
    const { error } = await withTimeoutToast(supabase
      .from('goals')
      .update({ status: 'active' })
      .eq('id', goal.id))
    if (error) throw error
    showToast('已恢复为进行中')
    fetchData()
  } catch {
    showToast('操作失败，请重试')
  }
}
```

**Step 3: 新增 confirmRestart**

```js
const confirmRestart = async (newEndDate) => {
  if (!restartTarget) return
  try {
    const { error } = await withTimeoutToast(supabase
      .from('goals')
      .update({ status: 'active', end_date: newEndDate })
      .eq('id', restartTarget.id))
    if (error) throw error
    setRestartTarget(null)
    showToast('已恢复为进行中')
    fetchData()
  } catch {
    showToast('操作失败，请重试')
  }
}
```

**Step 4: 渲染 DatePickerModal**

放在 GoalFormModal 之后、删除确认弹窗之前：

```jsx
<DatePickerModal
  isOpen={!!restartTarget}
  value={getDefaultRestartDate()}
  min={getTodayStr()}
  title="重新开始目标"
  description={restartTarget
    ? `为目标「${restartTarget.title}」选择新的截止日（原截止日：${formatChineseDate(restartTarget.end_date)}）`
    : null}
  confirmText="确认重新开始"
  onClose={() => setRestartTarget(null)}
  onConfirm={confirmRestart}
/>
```

**Step 5: 提交**

```bash
git add src/pages/GoalsPage.jsx
git commit -m "feat: 过期目标重新开始弹窗选新截止日"
```

### Task 4: 整体验证与上线

**Step 1: 同步 Trae 副本**

同步 `src/utils/goalRestart.js`、`src/components/DatePickerModal.jsx`、`src/pages/GoalsPage.jsx`。

**Step 2: lint + build**

```bash
npm --prefix "D:/trae-cn/builder文件夹/12_打卡工具项目/checkin-tool" run lint
ROLLDOWN_WORKER_THREADS=2 ROLLDOWN_MAX_BLOCKING_THREADS=2 RAYON_NUM_THREADS=2 npm --prefix "D:/trae-cn/builder文件夹/12_打卡工具项目/checkin-tool" run build
```

预期 lint 0 错误、build 成功。

**Step 3: 重跑纯函数测试**

```bash
node "C:/Users/LeoMessi/WorkBuddy/2026-09-20-14-03-06/_goaltest.mjs"
```

**Step 4: 推送并验收**

- 推送 main → 等 Actions success
- 抓线上 GoalsPage chunk，核验含「重新开始目标」「确认重新开始」及两条 toast 文案
- 用户真机验收设计文档中的 8 项清单
