import { useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import license from '../../../../LICENSE?raw'
import { useTranslation } from '../i18n'
import { openProjectURL } from '../../platform/links'
import { isMobile } from '../../platform/runtime'
import { useCompactLayout } from './useCompactLayout'

type Notice = { name: string; version: string; license: string; source: string; texts: { name: string; text: string }[] }

export function AppInformation() {
  const t = useTranslation()
  const compact = useCompactLayout()
  const [notices, setNotices] = useState<Notice[]>()
  const [error, setError] = useState('')
  const link = (label: string, url: string) => <button type="button" className="app-info-link" onClick={() => {
    void openProjectURL(url).catch(() => setError(t('无法打开链接')))
  }}>{t(label)}<ArrowUpRight size={15} aria-hidden="true" /></button>
  return <div className="app-information">
    <header className="about-heading">
      <img src={`${import.meta.env.BASE_URL}motion.svg`} width="56" height="56" alt="" />
      <div><h2>Motion</h2><p>{t('版本 {0}', import.meta.env.VITE_MOTION_VERSION)}</p></div>
    </header>
    <p>{t('本地优先的开源知识工作台，支持文档、数据库、画板、多项目空间与可选云同步。')}</p>
    <section aria-label={t('开源软件')}>
      <h3>{t('开源软件')}</h3>
      <p>{t('Motion 是自由及开源软件，采用 GNU 通用公共许可证第三版（GPL-3.0-only）。你可以按许可证条款使用、研究、修改和分发本软件。')}</p>
      {link('源代码', 'https://github.com/bitlap/motion')}
      {link('问题反馈', 'https://github.com/bitlap/motion/issues')}
      <details><summary>{t('查看完整开源许可')}</summary><pre className="license-text" tabIndex={0}>{license}</pre></details>
      <p className="app-info-secondary">{t('本软件按现状提供，不作任何担保，包括适销性或特定用途适用性的担保。完整条款以许可证原文为准。')}</p>
    </section>
    <section aria-label={t('关于作者')}>
      <h3>{t('关于作者')}</h3>
      <p>{t('由 bitlap 与 Motion 开源贡献者共同维护。感谢所有贡献代码、翻译和问题反馈的人。')}</p>
      {link('作者主页', 'https://github.com/bitlap')}
      {link('贡献者', 'https://github.com/bitlap/motion/graphs/contributors')}
    </section>
    <section aria-label={t('隐私与数据')}>
      <h3>{t('隐私与数据')}</h3>
      <p>{t('资料默认保存在本机。只有主动配置云同步后，文档和附件才会传输到所选 iCloud、COS 或 S3 服务。Motion 不内置广告或行为分析服务。')}</p>
      <p>{t('删除应用可能移除本机资料，请定期导出备份。断开云同步不会删除云端资料。同步状态不等于备份，也不表示其他设备已收到文件。')}</p>
    </section>
    <section aria-label={t('使用帮助')}>
      <h3>{t('使用帮助')}</h3>
      <p>{t('在侧栏管理项目空间、页面与回收站，通过页面菜单导出、打印或查看历史版本。「导入与导出」支持 Motion 备份、Notion、飞书 Markdown、XLSX 和 CSV。')}</p>
      {(compact || isMobile) && <p>{t('手机编辑工具栏提供撤销、重做、插入和文字格式。页面右上角“…”可查找当前页面、打开新标签、查看历史及调整外观。画板顶部“…”提供多选、复制粘贴、尺寸与位置；看板卡片“…”可移动分组。')}</p>}
      <p>{t('在设置中连接云服务可在设备间同步。iCloud 使用系统 Apple 账户；应用回到前台时继续检查同步。系统可能暂停后台任务。')}</p>
    </section>
    <section aria-label={t('第三方开源许可')}>
      <h3>{t('第三方开源许可')}</h3>
      <details onToggle={event => {
        if (event.currentTarget.open && !notices) {
          void import('../generated/open-source.json').then(module => setNotices(module.default), () => setError(t('无法加载开源许可')))
        }
      }}><summary>{t('查看依赖及许可声明')}</summary>
        {!notices && <p role="status">{t('正在加载…')}</p>}
        {notices?.map(item => <details className="dependency-notice" key={`${item.source}:${item.name}:${item.version}`}>
          <summary>{item.name} {item.version} · {item.license}</summary>
          <p className="app-info-secondary">{item.source}</p>
          {item.texts.map(text => <pre className="license-text" tabIndex={0} key={text.name}>{text.text}</pre>)}
        </details>)}
      </details>
    </section>
    {error && <p role="alert" className="form-error">{error}</p>}
  </div>
}
