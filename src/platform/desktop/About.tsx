import { AppInformation } from '../../shared/ui/AppInformation'

// 桌面关于窗口与应用设置复用版本、作者和许可说明，避免平台间内容漂移。
export function About() {
  return <main className="about-window"><AppInformation /></main>
}
