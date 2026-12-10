import TodoSection from '../components/TodoSection'

/**
 * 待办页：页面壳 + 待办列表
 * - 原「事项」双子 tab 拆分而来（2026-12-10 导航重构），倒计时已独立为 /countdown
 * - 数据仍由 TodoSection 自行加载（todos 表）
 */
function TasksPage() {
  return (
    <div className="px-4 py-6 pb-8">
      <h1 className="text-xl font-bold text-ink-900">待办</h1>
      <div className="mt-4">
        <TodoSection />
      </div>
    </div>
  )
}

export default TasksPage
