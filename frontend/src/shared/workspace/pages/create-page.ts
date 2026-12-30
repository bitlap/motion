import { block, defaultDatabase, newPage, type PageIcon, type PageType, type TextColor } from '../../data/model'
import { translate } from '../../i18n/locale'
import { createSheetBlock } from '../../sheet/sheet'

export type DocumentTemplate = {
  name: string
  icon: PageIcon
  color: TextColor
  sections: [string, 'text' | 'bullet' | 'numbered' | 'todo' | 'quote'][]
}

export const documentTemplates: DocumentTemplate[] = [
  {
    name: '会议纪要', icon: 'team', color: 'blue',
    sections: [['参会人', 'text'], ['讨论要点', 'bullet'], ['会议决议', 'numbered'], ['行动项', 'todo']],
  },
  {
    name: '工作周报', icon: 'calendar', color: 'green',
    sections: [['本周进展', 'bullet'], ['遇到的问题', 'bullet'], ['需要的支持', 'text'], ['下周计划', 'todo']],
  },
  {
    name: '项目计划', icon: 'flag', color: 'orange',
    sections: [['项目目标', 'text'], ['范围与交付物', 'bullet'], ['里程碑', 'numbered'], ['风险与应对', 'bullet'], ['下一步', 'todo']],
  },
  {
    name: '技术方案', icon: 'code', color: 'purple',
    sections: [['背景与目标', 'text'], ['方案设计', 'text'], ['接口与数据结构', 'text'], ['测试计划', 'todo'], ['上线与回滚', 'numbered']],
  },
  {
    name: '故障复盘', icon: 'shield', color: 'red',
    sections: [['影响范围', 'text'], ['事件时间线', 'numbered'], ['根因分析', 'text'], ['恢复过程', 'bullet'], ['改进措施', 'todo']],
  },
  {
    name: '阅读笔记', icon: 'book', color: 'blue',
    sections: [['书名与作者', 'text'], ['核心观点', 'bullet'], ['原文摘录', 'quote'], ['我的思考', 'text']],
  },
]

// 模板只在提交时展开，每次都生成独立的普通块。保存和同步无需知道模板的存在。
export function createTypedPage(parentId: string | null, title: string, type: PageType, template?: DocumentTemplate) {
  const page = newPage(parentId, title, type === 'document' ? 'file' : type)
  if (type === 'database') {
    page.database = defaultDatabase()
    page.blocks = []
  } else if (type === 'sheet') {
    page.sheet = true
    page.blocks = [createSheetBlock(Array.from({ length: 6 }, () => Array<string>(5).fill('')))]
  } else if (template) {
    page.title ||= translate(template.name)
    page.icon = template.icon
    page.blocks = template.sections.flatMap(([heading, kind]) => [block('h2', translate(heading)), block(kind)])
  }
  return page
}
