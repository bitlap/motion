import { translate } from '../i18n'
import {
  Archive, AudioLines, Award, BadgeCheck, Backpack, Banknote, Bell, BookOpen, Bookmark,
  Briefcase, Building2, CalendarDays, Camera, ChartNoAxesColumn, CircleHelp, ClipboardList,
  Clock, Cloud, Code2, Coffee, Compass, FileCode2, FileText, Film, Flag, Flame,
  FlaskConical, Folder, FolderOpen, GitBranch, Globe, GraduationCap, Hammer, Hash,
  Headphones, Heart, House, Image, Inbox, Landmark, Layers3, Leaf, Lightbulb, Link2, ListTodo,
  LockKeyhole, Mail, MapPin, Megaphone, MessageSquare, Monitor, Moon, Mountain, Music,
  Newspaper, NotebookPen, Package, Palette, Paperclip, PenTool, Phone, Plane, Presentation,
  Puzzle, Receipt, Rocket, Ruler, Search, Settings2, Shield, ShoppingBag, Sparkles, Star,
  Sun, Table2, TableProperties, Tag, Target, Terminal, Timer, Trophy, Users, Wallet, WandSparkles, Wrench, Zap,
  type LucideIcon,
} from 'lucide-react'

type Glyph = readonly [component: LucideIcon, label: string, keywords?: string]
type IconGroup = Record<string, Glyph>

const common = {
  home: [House, '主页', 'home 工作台'],
  file: [FileText, '文档', 'document 文字'],
  book: [BookOpen, '书籍', 'book 笔记 阅读'],
  inbox: [Inbox, '收件箱'],
  spark: [Sparkles, '星光', 'sparkles'],
  star: [Star, '星标', '收藏'],
  folder: [Folder, '文件夹'],
  bookmark: [Bookmark, '书签'],
  calendar: [CalendarDays, '日历', '日期 行程'],
  clock: [Clock, '时钟', '时间'],
  search: [Search, '搜索', '找 查找'],
  settings: [Settings2, '设置', '配置'],
} satisfies IconGroup

const documents = {
  note: [NotebookPen, '笔记', 'note 便签 笔'],
  sheet: [Table2, '表格', 'sheet spreadsheet'],
  database: [TableProperties, '多维表格', 'database base 数据库'],
  'folder-open': [FolderOpen, '打开文件夹', 'folder'],
  archive: [Archive, '档案', '存档 归档'],
  clipboard: [ClipboardList, '清单', 'clipboard 列表'],
  tag: [Tag, '标签', 'tag'],
  attachment: [Paperclip, '附件', 'paperclip 文件'],
  link: [Link2, '链接', 'link 网址'],
  news: [Newspaper, '报刊', 'newspaper 新闻'],
  presentation: [Presentation, '演示', 'presentation PPT 幻灯片'],
  receipt: [Receipt, '账单', 'receipt 发票'],
  layers: [Layers3, '图层', 'layers 层叠'],
} satisfies IconGroup

const projects = {
  briefcase: [Briefcase, '公文包', 'briefcase 项目 工作'],
  target: [Target, '目标', 'target OKR'],
  flag: [Flag, '旗帜', 'flag 里程碑'],
  'to-do': [ListTodo, '待办', 'todo 任务'],
  rocket: [Rocket, '火箭', 'rocket 发布 上线'],
  team: [Users, '团队', 'users 成员 群组'],
  building: [Building2, '公司', 'building 办公楼'],
  chart: [ChartNoAxesColumn, '图表', 'chart 统计 数据'],
  trophy: [Trophy, '奖杯', 'trophy 成就'],
  award: [Award, '奖章', 'award 荣誉'],
  verified: [BadgeCheck, '认证', 'verified check 完成'],
  megaphone: [Megaphone, '宣传', 'megaphone 公告 喇叭'],
} satisfies IconGroup

const technology = {
  code: [Code2, '代码', 'code 编程 开发'],
  terminal: [Terminal, '终端', 'terminal shell 命令行'],
  'source-file': [FileCode2, '源码文件', 'source code'],
  'git-branch': [GitBranch, '分支', 'git branch 版本'],
  globe: [Globe, '网络', 'globe web 地球'],
  cloud: [Cloud, '云', 'cloud 云端'],
  monitor: [Monitor, '电脑', 'monitor 屏幕'],
  package: [Package, '软件包', 'package 包裹'],
  puzzle: [Puzzle, '插件', 'puzzle 拼图'],
  laboratory: [FlaskConical, '实验', 'lab laboratory 烧瓶'],
  shield: [Shield, '安全', 'shield 盾牌 保护'],
  lock: [LockKeyhole, '锁', 'lock 密码 隐私'],
} satisfies IconGroup

const creative = {
  image: [Image, '图片', 'image photo 相册'],
  camera: [Camera, '相机', 'camera 摄影 拍照'],
  film: [Film, '影片', 'film video 视频'],
  music: [Music, '音乐', 'music 音符'],
  audio: [AudioLines, '音频', 'audio 波形'],
  headphones: [Headphones, '耳机', 'headphones 播客'],
  palette: [Palette, '调色板', 'palette 绘画 设计'],
  pen: [PenTool, '钢笔', 'pen 写作'],
  ruler: [Ruler, '尺子', 'ruler 测量'],
  wand: [WandSparkles, '魔法棒', 'wand 魔法'],
  idea: [Lightbulb, '灵感', 'idea 灯泡'],
  lightning: [Zap, '闪电', 'zap lightning 快速'],
} satisfies IconGroup

const life = {
  coffee: [Coffee, '咖啡', 'coffee 饮料'],
  heart: [Heart, '爱心', 'heart 喜欢 健康'],
  leaf: [Leaf, '叶子', 'leaf 植物 自然'],
  mountain: [Mountain, '山峰', 'mountain 户外'],
  plane: [Plane, '飞机', 'plane 旅行'],
  location: [MapPin, '地点', 'location pin 位置 地图'],
  compass: [Compass, '指南针', 'compass 探索'],
  backpack: [Backpack, '背包', 'backpack'],
  education: [GraduationCap, '学习', 'education 毕业 学校'],
  wallet: [Wallet, '钱包', 'wallet 财务'],
  banknote: [Banknote, '钞票', 'banknote 金钱'],
  shopping: [ShoppingBag, '购物袋', 'shopping bag'],
} satisfies IconGroup

const general = {
  bank: [Landmark, '机构', 'bank 银行 建筑'],
  sun: [Sun, '太阳', 'sun 日间'],
  moon: [Moon, '月亮', 'moon 夜间'],
  flame: [Flame, '火焰', 'fire flame 热门'],
  mail: [Mail, '邮件', 'mail 信封'],
  phone: [Phone, '电话', 'phone'],
  message: [MessageSquare, '消息', 'message 聊天'],
  bell: [Bell, '提醒', 'bell 通知'],
  timer: [Timer, '计时', 'timer 秒表'],
  wrench: [Wrench, '扳手', 'wrench 工具'],
  hammer: [Hammer, '锤子', 'hammer 工具'],
  hashtag: [Hash, '井号', 'hash 话题'],
  help: [CircleHelp, '帮助', 'help 问号'],
} satisfies IconGroup

export const icons = { ...common, ...documents, ...projects, ...technology, ...creative, ...life, ...general }
export type PageIcon = keyof typeof icons | `emoji:${string}` | `image:${string}`
export const isImageIcon = (value: unknown): value is `image:${string}` =>
  typeof value === 'string' && /^image:(png|jpeg|webp|gif):[a-f0-9]{64}$/.test(value)
export const isEmojiIcon = (value: unknown): value is `emoji:${string}` =>
  typeof value === 'string' && value.length <= 38 && /^emoji:[\p{Extended_Pictographic}\p{Regional_Indicator}][\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\uFE0F\u200D]*$/u.test(value)
export const isPageIcon = (value: unknown): value is PageIcon => isImageIcon(value) || isEmojiIcon(value) || typeof value === 'string' && Object.hasOwn(icons, value)

const groupedIcons = [
  ['常用', common], ['文档', documents], ['项目', projects], ['技术', technology],
  ['创作', creative], ['生活', life], ['其他', general],
] as const
export const iconGroups = groupedIcons.map(([label, glyphs]) => ({ label, keys: Object.keys(glyphs) as (keyof typeof icons)[] }))

export function searchIcons(query: string): (keyof typeof icons)[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return (Object.keys(icons) as (keyof typeof icons)[]).filter(key => {
    const [, label, keywords] = icons[key]
    const text = [key, label, translate(label), keywords].join(' ').toLocaleLowerCase()
    return terms.every(term => text.includes(term))
  })
}
