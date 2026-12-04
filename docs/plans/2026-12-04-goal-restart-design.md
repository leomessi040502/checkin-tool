# 目标「重新开始」交互优化设计（2026-12-04）

## 背景

过期目标点「重新开始」时，现状只写 `status='active'`，不改截止日；刷新后自动判定立刻把状态写回 `expired`，关联待办也被触发器再次勾回完成，用户感知为“重新开始无效”。此外，已完成目标若有目标次数且已达标，重新开始后会立刻弹回 `completed`。

## 已确认的决策

1. **只给「已过期/提前结束」的周期目标弹窗**选新截止日；已完成目标、长期目标不弹窗
2. **数据库触发器不改**：保留 012 的 `status → active` 时关联待办恢复未完成的现有逻辑
3. 已完成目标直接恢复前做防御检查：次数已达标或周期目标截止日已过时，toast 拦截并提示先编辑
4. 采用方案 B：扩展现有 `DatePickerModal` 的可选文案参数，直接作为「重新开始」弹窗，不新增确认层

## 现状代码依据

- `GoalsPage.jsx:229-245` `handleRestart` 仅 `update({ status: 'active' })`
- `GoalsPage.jsx:11-18` `getEffectiveStatus`：active 目标先判次数达标，再判周期目标截止日过期
- `GoalsPage.jsx:141-165` 刷新时自动把 active 且达标/过期的目标写回终态（仅创建者）
- `012_goal_todo_link.sql:32-35` 触发器已在 `status → active` 时将关联待办 `completed_at = NULL`
- `DatePickerModal.jsx` 已支持 `min`、默认值、点确定才回调；项目明确不使用原生日期控件

## 详细设计

### 1. DatePickerModal 增加可选文案参数

新增三个 props，均有默认值，现有调用行为完全不变：

```js
DatePickerModal({
  isOpen, value, min, max, onClose, onConfirm,
  title = '选择日期',
  description = null,
  confirmText = '确定',
})
```

- 标题区显示 `title`
- `description` 非空时显示在标题下方（`text-xs text-ink-400`）
- 底部确认按钮显示 `confirmText`

### 2. GoalsPage 新增重新开始弹窗状态

- 新增 `restartTarget`（目标对象或 null）
- 点击「重新开始」时按目标状态/类型分流（见行为矩阵）
- 过期周期目标通过 `setRestartTarget(goal)` 打开 DatePickerModal

### 3. 过期周期目标的弹窗参数

- `title`：`重新开始目标`
- `description`：`为目标「${goal.title}」选择新的截止日（原截止日：${formatChineseDate(goal.end_date)}）`
- `min`：今天（`getTodayStr()`）
- 默认 `value`：今天 + 7 天（`formatDateStr` 计算）
- `confirmText`：`确认重新开始`
- `onConfirm`：一次更新 `{ status: 'active', end_date: 新日期 }`，成功后关闭弹窗、toast「已恢复为进行中」、刷新数据

一次 UPDATE 同时写 status 和 end_date，避免出现“先 active 又被判回 expired”的中间态。

### 4. 防御检查（不发状态更新）

适用于所有终态目标，在打开弹窗或直接恢复之前执行：

1. 有 `target_count` 且 `currentCount >= target_count` → toast：
   `该目标累计次数已达标，请先编辑调整目标次数再重新开始`
2. 仅对**已完成**的周期目标：`end_date` 已过 → toast：
   `该目标截止日已过，请先编辑调整截止日再重新开始`
   （过期周期目标走弹窗选新日期，不做此项拦截）

### 5. 行为矩阵

| 目标状态 / 类型 | 点「重新开始」的行为 |
|---|---|
| expired + periodic | 次数已达标 → toast 拦截；否则弹窗选新截止日，确认后一次更新 status + end_date |
| completed + 任意类型 | 次数已达标 → toast 拦截；否则若为 periodic 且截止日已过 → toast 拦截；其余直接恢复 active |
| expired + lifelong | 次数已达标 → toast 拦截；否则直接恢复 active（长期目标不会自动过期） |
| 非创建者 | 不显示按钮；处理器再次校验 owner |

### 6. 数据库

**不改触发器、不改自动判定逻辑、不新增迁移、无需用户执行 SQL。**

`confirmRestart` 的 UPDATE 包含 `status`，012 的 `AFTER UPDATE OF status` 触发器正常触发，关联待办自动恢复未完成。

## 边界说明

- 默认日期为今天 + 7 天，最早可选今天；`getDaysRemaining=0` 不会判过期
- 长期目标即使遗留 end_date，也不会自动过期（判定限定 periodic）
- 已完成目标编辑次数/日期不会改变 status，需调整后再点重新开始
- 取消日历弹窗不产生任何写入

## 验收清单

1. 过期周期目标点「重新开始」→ 弹窗标题/说明/按钮文案正确，默认今天 + 7 天，最早今天
2. 选新日期并确认 → 目标变「进行中」、截止日更新、关联待办恢复未完成
3. 取消 → 目标与待办均无变化
4. 已完成且次数已达标 → toast 拦截，状态不变
5. 已完成、无次数、周期目标截止日已过 → toast 拦截
6. 已完成但无弹回风险 → 直接恢复进行中
7. 长期目标重新开始 → 不弹窗，直接恢复
8. 回归：待办页、目标表单等现有 DatePickerModal 调用行为不变
