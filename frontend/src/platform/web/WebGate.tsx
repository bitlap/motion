import { useEffect, useState } from 'react'
import { App } from '../../windows'
import { useTranslation } from '../../shared/i18n'
import { authorized, login, disconnect } from './client'
import './web.css'

export function WebGate() {
  const t = useTranslation()
  const [connected, setConnected] = useState(authorized)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  const [notice, setNotice] = useState('')
  const [conflict, setConflict] = useState(false)
  useEffect(() => {
    const logout = () => {
      setConnected(false)
      setNotice('')
      setError(t('连接已结束，请重新登录'))
      setOffline(false)
      setConflict(false)
    }
    const disconnected = () => setOffline(true)
    const restored = () => setOffline(false)
    const notify = () => setConflict(true)
    const restoredDraft = () => setNotice('已恢复未保存的编辑')
    const full = () => setNotice('浏览器草稿空间不足，保存成功前请勿刷新或关闭页面')
    window.addEventListener('motion-draft-full', full)
    window.addEventListener('motion-draft-restored', restoredDraft)
    window.addEventListener('motion-signout', logout)
    window.addEventListener('motion-web-disconnected', disconnected)
    window.addEventListener('motion-web-connected', restored)
    window.addEventListener('motion-web-conflict', notify)
    return () => {
      window.removeEventListener('motion-draft-full', full)
      window.removeEventListener('motion-draft-restored', restoredDraft)
      window.removeEventListener('motion-signout', logout)
      window.removeEventListener('motion-web-disconnected', disconnected)
      window.removeEventListener('motion-web-connected', restored)
      window.removeEventListener('motion-web-conflict', notify)
    }
  }, [t])
  if (connected) return <>
    <App />
    {(offline || conflict || notice) && <div className="web-notice" role="status">
      {offline ? t('连接已中断，请保持桌面端运行') : conflict ? t('检测到同时编辑，已保留冲突副本') : t(notice)}
      <button className="soft-button" onClick={offline ? disconnect : () => conflict ? setConflict(false) : setNotice('')}>
        {offline ? t('断开连接') : t('关闭')}
      </button>
    </div>}
  </>
  return <main className="web-login">
    <form onSubmit={async event => {
      event.preventDefault()
      if (busy) return
      const form = event.currentTarget
      setBusy(true)
      try {
        await login(String(new FormData(form).get('password')))
        form.reset()
        setError('')
        setConnected(true)
      } catch (e) {
        setError(e instanceof TypeError ? t('连接已中断，请保持桌面端运行')
          : e instanceof Error && e.message === '429' ? t('连接次数过多，请稍后重试') : t('访问密码有误'))
      } finally { setBusy(false) }
    }}>
      <img src="./motion.svg" width="46" height="46" alt="" />
      <h1>{t('连接到 Motion')}</h1>
      <label htmlFor="web-pass">{t('请在桌面端「设置 → 通用 → Web 访问」查看密码')}</label>
      <input name="password" id="web-pass" aria-label={t('访问密码')} placeholder={t('访问密码')}
        type="password" autoFocus required maxLength={64} autoComplete="current-password" />
      <button className="primary" disabled={busy}>{t('连接')}</button>
      {error && <div role="alert" className="form-error">{error}</div>}
    </form>
  </main>
}
