import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { supabase, supabaseAnonKey } from '../lib/supabase'
import { withTimeoutToast } from '../utils/apiWrapper'
import { formatChineseDate } from '../utils/date'
import { showToast } from '../components/Toast'

function ProfilePage() {
  const { user, signOut, updateUsername, updatePassword, deleteAccount } = useAuth()
  const navigate = useNavigate()

  const [stats, setStats] = useState({ total: 0, byCategory: {} })
  const [categories, setCategories] = useState([])
  const [createdAt, setCreatedAt] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loggingOut, setLoggingOut] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)

  // 修改用户名状态
  const [showUsernameModal, setShowUsernameModal] = useState(false)
  const [newUsername, setNewUsername] = useState('')
  const [usernameError, setUsernameError] = useState('')
  const [updatingUsername, setUpdatingUsername] = useState(false)

  // 修改密码状态
  const [showPasswordModal, setShowPasswordModal] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordError, setPasswordError] = useState('')
  const [updatingPassword, setUpdatingPassword] = useState(false)

  // 注销账号状态
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [deletePassword, setDeletePassword] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [deletingAccount, setDeletingAccount] = useState(false)

  // 微信提醒状态
  const [reminderToken, setReminderToken] = useState(null)
  const [showReminderModal, setShowReminderModal] = useState(false)
  const [tokenInput, setTokenInput] = useState('')
  const [reminderError, setReminderError] = useState('')
  const [savingReminder, setSavingReminder] = useState(false)
  const [testingReminder, setTestingReminder] = useState(false)
  const [confirmDisable, setConfirmDisable] = useState(false)

  /** 查询当前用户的打卡统计（总数 + 各分类次数） */
  const fetchStats = useCallback(async () => {
    if (!user) return
    try {
      // 一次并行查出分类、总次数、全部打卡的分类归属，避免每个分类单独发一次 count 请求
      const [catsRes, totalRes, rowsRes] = await Promise.all([
        withTimeoutToast(supabase.from('categories').select('id, name, icon').eq('user_id', user.id)),
        withTimeoutToast(supabase.from('checkins').select('*', { count: 'exact', head: true }).eq('user_id', user.id)),
        withTimeoutToast(supabase.from('checkins').select('category_id').eq('user_id', user.id)),
      ])

      const cats = catsRes.data || []
      setCategories(cats)

      // 各分类次数：在前端按 category_id 归集（1 次查询替代 N 次 count）
      const byCategory = {}
      const rows = rowsRes.data || []
      rows.forEach((r) => {
        if (r.category_id) byCategory[r.category_id] = (byCategory[r.category_id] || 0) + 1
      })

      setStats({ total: totalRes.count || 0, byCategory })
    } catch {
      // 查询失败时保持默认值，不崩溃
    }
  }, [user])

  /** 查询注册时间 */
  const fetchProfile = useCallback(async () => {
    if (!user) return
    try {
      const { data } = await withTimeoutToast(supabase
        .from('profiles')
        .select('created_at')
        .eq('id', user.id)
        .single())
      if (data?.created_at) setCreatedAt(data.created_at)
    } catch {
      // 查询失败忽略
    }
  }, [user])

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

  useEffect(() => {
    const load = async () => {
      setLoading(true)
      await Promise.all([fetchStats(), fetchProfile(), fetchReminder()])
      setLoading(false)
    }
    load()
  }, [fetchStats, fetchProfile, fetchReminder])

  const handleLogout = async () => {
    setLoggingOut(true)
    try {
      await signOut()
    } catch {
      // 忽略退出错误
    } finally {
      setLoggingOut(false)
      setShowConfirm(false)
      navigate('/login', { replace: true })
    }
  }

  /** 修改用户名 */
  const handleUpdateUsername = async () => {
    setUsernameError('')

    // 格式校验
    if (!newUsername || newUsername.length < 2 || newUsername.length > 20) {
      setUsernameError('用户名需2-20字符，支持中英文数字')
      return
    }
    if (!/^[\u4e00-\u9fa5a-zA-Z0-9]{2,20}$/.test(newUsername)) {
      setUsernameError('用户名仅支持中英文数字')
      return
    }
    if (newUsername === user?.username) {
      setUsernameError('新用户名与当前相同')
      return
    }

    setUpdatingUsername(true)
    try {
      await updateUsername(newUsername)
      setShowUsernameModal(false)
      setNewUsername('')
    } catch (err) {
      if (err.message === 'USERNAME_EXISTS') {
        setUsernameError('用户名已被使用，请换一个')
      } else {
        setUsernameError('修改失败，请重试')
      }
    } finally {
      setUpdatingUsername(false)
    }
  }

  /** 修改密码 */
  const handleUpdatePassword = async () => {
    setPasswordError('')

    // 格式校验
    if (!newPassword || newPassword.length < 6 || newPassword.length > 20) {
      setPasswordError('密码需6-20字符，支持中英文数字')
      return
    }
    if (!/^[\u4e00-\u9fa5a-zA-Z0-9]{6,20}$/.test(newPassword)) {
      setPasswordError('密码仅支持中英文数字')
      return
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('两次输入的密码不一致')
      return
    }

    setUpdatingPassword(true)
    try {
      await updatePassword(newPassword)
      setShowPasswordModal(false)
      setNewPassword('')
      setConfirmPassword('')
    } catch {
      setPasswordError('修改失败，请重试')
    } finally {
      setUpdatingPassword(false)
    }
  }

  /** 注销账号 */
  const handleDeleteAccount = async () => {
    setDeleteError('')

    if (!deletePassword) {
      setDeleteError('请输入密码')
      return
    }

    setDeletingAccount(true)
    try {
      await deleteAccount(deletePassword)
      // 账号已删除，跳转登录页
      setShowDeleteModal(false)
      navigate('/login', { replace: true })
    } catch (err) {
      if (err.message === 'PASSWORD_INCORRECT') {
        setDeleteError('密码错误，请重新输入')
      } else {
        setDeleteError('注销失败，请重试')
      }
    } finally {
      setDeletingAccount(false)
    }
  }

  /** 保存微信提醒 token */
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
      // 写完必须回读一次：只信任落库后的结果，避免「界面显示已开启、库里其实没写进去」
      const { data, error } = await withTimeoutToast(supabase
        .from('user_reminders')
        .upsert(
          { user_id: user.id, push_token: token, updated_at: new Date().toISOString() },
          { onConflict: 'user_id' },
        )
        .select('push_token')
        .maybeSingle())
      if (error) throw error
      if (!data?.push_token) throw new Error('NOT_PERSISTED')
      setReminderToken(data.push_token)
      setTokenInput('')
      showToast('已保存，可点「发一条测试提醒」验证', 'success')
    } catch (err) {
      // 把数据库的真实错误码显示出来，便于定位（本项目仅两人自用）
      setReminderError(
        err?.message === 'NOT_PERSISTED'
          ? '保存未生效（数据库没有写进去），请重试'
          : `保存失败：${err?.message || '未知错误'}`,
      )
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
      setConfirmDisable(false)
      showToast('已关闭微信提醒', 'success')
    } catch {
      setReminderError('关闭失败，请重试')
    } finally {
      setSavingReminder(false)
    }
  }

  return (
    <div className="px-4 py-6">
      {/* 用户信息卡片 */}
      <div className="mb-6 rounded-2xl bg-gradient-to-br from-primary-500 to-primary-700 px-6 py-8 text-white">
        <div className="flex items-center gap-3">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-primary-800 text-lg font-semibold text-white">
            {user?.username?.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-lg font-bold">{user?.username || '用户'}</h1>
            {createdAt && (
              <p className="mt-1 text-xs text-white/70">
                加入于 {formatChineseDate(createdAt)}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* 打卡统计 */}
      <div className="card mb-6 p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="section-title">打卡统计</h2>
          {/* 完整统计入口（2026-12-10 导航重构：统计从底栏移入「我的」） */}
          <button
            type="button"
            onClick={() => navigate('/stats')}
            className="text-xs text-primary-600 transition-colors hover:text-primary-800"
          >
            查看全部 ›
          </button>
        </div>
        {loading ? (
          <div className="py-6 text-center text-sm text-ink-400">加载中…</div>
        ) : (
          <>
            {/* 累计总数 */}
            <div className="mb-3 flex items-center justify-between border-l-[3px] border-primary-600 bg-primary-50 px-4 py-3 pl-3">
              <span className="text-sm text-ink-600">累计打卡</span>
              <span className="text-xl font-bold text-primary-800">{stats.total} 次</span>
            </div>
            {/* 分类统计 */}
            {categories.length === 0 ? (
              <div className="py-4 text-center text-xs text-ink-400">还没有分类，去打卡页添加吧</div>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {categories.map((cat) => (
                  <div
                    key={cat.id}
                    className="card flex flex-col items-center border-l-[3px] border-primary-600 py-3 pl-3"
                  >
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-100 text-lg">
                      {cat.icon}
                    </span>
                    <span className="mt-1 text-xs text-ink-400">{cat.name}</span>
                    <span className="text-base font-bold text-primary-800">
                      {stats.byCategory[cat.id] || 0} 次
                    </span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* 设置区域 */}
      <div className="card mb-6 p-4">
        <h2 className="section-title mb-3">账号设置</h2>
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => { setNewUsername(user?.username || ''); setUsernameError(''); setShowUsernameModal(true) }}
            className="flex w-full items-center justify-between rounded-lg border border-primary-200 bg-white px-3 py-3 text-sm text-ink-600 transition-colors hover:bg-primary-50"
          >
            <span>修改用户名</span>
            <span className="text-ink-400">›</span>
          </button>
          <button
            type="button"
            onClick={() => { setNewPassword(''); setConfirmPassword(''); setPasswordError(''); setShowPasswordModal(true) }}
            className="flex w-full items-center justify-between rounded-lg border border-primary-200 bg-white px-3 py-3 text-sm text-ink-600 transition-colors hover:bg-primary-50"
          >
            <span>修改密码</span>
            <span className="text-ink-400">›</span>
          </button>
          <button
            type="button"
            onClick={() => { setTokenInput(''); setReminderError(''); setConfirmDisable(false); setShowReminderModal(true) }}
            className="flex w-full items-center justify-between rounded-lg border border-primary-200 bg-white px-3 py-3 text-sm text-ink-600 transition-colors hover:bg-primary-50"
          >
            <span>微信提醒</span>
            <span className={reminderToken ? 'text-xs text-success-600' : 'text-ink-400'}>
              {reminderToken ? '已开启' : '未开启 ›'}
            </span>
          </button>
        </div>
      </div>

      {/* 退出登录按钮 */}
      <button
        type="button"
        onClick={() => setShowConfirm(true)}
        disabled={loggingOut}
        className="w-full rounded-lg border border-red-200 bg-white py-2.5 text-sm font-medium text-red-500 transition-colors hover:bg-red-50"
      >
        退出登录
      </button>

      {/* 注销账号按钮 */}
      <button
        type="button"
        onClick={() => { setDeletePassword(''); setDeleteError(''); setShowDeleteModal(true) }}
        className="mt-3 w-full py-2.5 text-center text-xs text-ink-400 underline transition-colors hover:text-red-500"
      >
        注销账号
      </button>

      {/* 退出确认弹窗 */}
      {showConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-6"
          onClick={() => !loggingOut && setShowConfirm(false)}
        >
          <div
            className="w-full max-w-xs rounded-2xl bg-white p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-center text-sm font-medium text-ink-900">
              确认退出登录？
            </p>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={() => setShowConfirm(false)}
                disabled={loggingOut}
                className="flex-1 rounded-lg border border-primary-200 bg-white py-2.5 text-sm font-medium text-ink-600 transition-colors hover:bg-primary-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleLogout}
                disabled={loggingOut}
                className="flex-1 rounded-lg bg-red-500 py-2.5 text-sm font-medium text-white transition-colors hover:bg-red-600"
              >
                {loggingOut ? '退出中…' : '确认'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 修改用户名弹窗 */}
      {showUsernameModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-6"
          onClick={() => !updatingUsername && setShowUsernameModal(false)}
        >
          <div
            className="w-full max-w-xs rounded-2xl bg-white p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="mb-4 text-center text-base font-bold text-ink-900">修改用户名</h3>
            <input
              type="text"
              value={newUsername}
              onChange={(e) => { setNewUsername(e.target.value); setUsernameError('') }}
              maxLength={20}
              placeholder="输入新用户名"
              className="w-full rounded-lg border border-primary-200 px-3 py-2.5 text-sm outline-none focus:border-primary-500"
            />
            <div className="mt-1 text-right text-xs text-ink-400">{newUsername.length}/20</div>
            {usernameError && (
              <p className="mb-2 text-xs text-red-500">{usernameError}</p>
            )}
            <div className="mt-3 flex gap-3">
              <button
                type="button"
                onClick={() => setShowUsernameModal(false)}
                disabled={updatingUsername}
                className="flex-1 rounded-lg border border-primary-200 bg-white py-2.5 text-sm font-medium text-ink-600 transition-colors hover:bg-primary-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleUpdateUsername}
                disabled={updatingUsername}
                className={`flex-1 rounded-lg py-2.5 text-sm font-medium text-white transition-colors ${
                  updatingUsername
                    ? 'cursor-not-allowed bg-primary-300'
                    : 'bg-primary-500 hover:bg-primary-600'
                }`}
              >
                {updatingUsername ? '保存中…' : '确认'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 修改密码弹窗 */}
      {showPasswordModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-6"
          onClick={() => !updatingPassword && setShowPasswordModal(false)}
        >
          <div
            className="w-full max-w-xs rounded-2xl bg-white p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="mb-4 text-center text-base font-bold text-ink-900">修改密码</h3>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => { setNewPassword(e.target.value); setPasswordError('') }}
              maxLength={20}
              placeholder="输入新密码（6-20字符）"
              className="w-full rounded-lg border border-primary-200 px-3 py-2.5 text-sm outline-none focus:border-primary-500"
            />
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => { setConfirmPassword(e.target.value); setPasswordError('') }}
              maxLength={20}
              placeholder="再次输入新密码"
              className="mt-3 w-full rounded-lg border border-primary-200 px-3 py-2.5 text-sm outline-none focus:border-primary-500"
            />
            {passwordError && (
              <p className="mb-2 mt-2 text-xs text-red-500">{passwordError}</p>
            )}
            <div className="mt-3 flex gap-3">
              <button
                type="button"
                onClick={() => setShowPasswordModal(false)}
                disabled={updatingPassword}
                className="flex-1 rounded-lg border border-primary-200 bg-white py-2.5 text-sm font-medium text-ink-600 transition-colors hover:bg-primary-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleUpdatePassword}
                disabled={updatingPassword}
                className={`flex-1 rounded-lg py-2.5 text-sm font-medium text-white transition-colors ${
                  updatingPassword
                    ? 'cursor-not-allowed bg-primary-300'
                    : 'bg-primary-500 hover:bg-primary-600'
                }`}
              >
                {updatingPassword ? '保存中…' : '确认'}
              </button>
            </div>
          </div>
        </div>
      )}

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

            {reminderToken && !confirmDisable && (
              <button
                type="button"
                onClick={() => setConfirmDisable(true)}
                disabled={savingReminder}
                className="mt-3 w-full text-center text-xs text-ink-400 underline transition-colors hover:text-red-500"
              >
                关闭提醒
              </button>
            )}

            {reminderToken && confirmDisable && (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3">
                <p className="mb-2 text-center text-xs text-ink-600">
                  关闭后将不再推送每日提醒，确定吗？
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDisable(false)}
                    disabled={savingReminder}
                    className="flex-1 rounded-lg border border-primary-200 bg-white py-2 text-xs font-medium text-ink-600 transition-colors hover:bg-primary-50"
                  >
                    再想想
                  </button>
                  <button
                    type="button"
                    onClick={handleDisableReminder}
                    disabled={savingReminder}
                    className="flex-1 rounded-lg bg-red-500 py-2 text-xs font-medium text-white transition-colors hover:bg-red-600"
                  >
                    {savingReminder ? '关闭中…' : '确认关闭'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 注销账号确认弹窗 */}
      {showDeleteModal && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 px-6"
          onClick={() => !deletingAccount && setShowDeleteModal(false)}
        >
          <div
            className="w-full max-w-xs rounded-2xl bg-white p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="mb-2 text-center text-base font-bold text-red-600">
              注销账号
            </h3>
            <p className="mb-3 text-center text-xs text-ink-600">
              注销后所有数据将永久删除，不可恢复
            </p>
            <p className="mb-2 text-center text-xs text-ink-400">
              打卡记录、分类、目标、倒计时、待办都将被清除
            </p>
            <div className="mb-2">
              <label className="mb-1 block text-xs text-ink-600">
                请输入密码确认
              </label>
              <input
                type="password"
                value={deletePassword}
                onChange={(e) => { setDeletePassword(e.target.value); setDeleteError('') }}
                maxLength={20}
                placeholder="输入密码"
                className="w-full rounded-lg border border-primary-200 px-3 py-2.5 text-sm outline-none focus:border-red-500"
              />
            </div>
            {deleteError && (
              <p className="mb-2 text-center text-xs text-red-500">{deleteError}</p>
            )}
            <div className="mt-3 flex gap-3">
              <button
                type="button"
                onClick={() => setShowDeleteModal(false)}
                disabled={deletingAccount}
                className="flex-1 rounded-lg border border-primary-200 bg-white py-2.5 text-sm font-medium text-ink-600 transition-colors hover:bg-primary-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleDeleteAccount}
                disabled={deletingAccount}
                className={`flex-1 rounded-lg py-2.5 text-sm font-medium text-white transition-colors ${
                  deletingAccount
                    ? 'cursor-not-allowed bg-red-300'
                    : 'bg-red-500 hover:bg-red-600'
                }`}
              >
                {deletingAccount ? '注销中…' : '确认注销'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default ProfilePage
