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
