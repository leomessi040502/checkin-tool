import CountdownSection from '../components/CountdownSection'

/**
 * 倒计时页：页面壳 + 倒计时列表
 * - 原「事项」双子 tab 拆分而来（2026-12-10 导航重构）
 * - 数据仍由 CountdownSection 自行加载（countdowns 表）
 */
function CountdownPage() {
  return (
    <div className="px-4 py-6 pb-8">
      <h1 className="text-xl font-bold text-ink-900">倒计时</h1>
      <div className="mt-4">
        <CountdownSection />
      </div>
    </div>
  )
}

export default CountdownPage
