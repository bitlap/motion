"""从政策正文生成文章和章节目录，页面外观由官网统一提供。"""
import re
from html import escape
from pathlib import Path

SOURCE = Path(__file__).parent / 'privacy'
POLICIES = {
    'zh-CN': ('PRIVACY.md', '', '了解 Motion 如何处理本地资料、可选云同步、第三方服务，以及如何管理和删除数据。'),
    'en': ('PRIVACY.en.md', 'en.html', 'Learn how Motion handles local data, optional cloud sync, third-party services, and your choices for managing and deleting data.'),
}


def render_policy(lang, contents):
    text = (SOURCE / POLICIES[lang][0]).read_text(encoding='utf-8')
    # 仅使用现有政策的标题、段落、列表、加粗和 HTTPS 链接。原始 HTML 按文本处理。
    blocks = re.split(r'\n{2,}', escape(text.strip(), quote=False))
    heading, dates, intro, summary, *sections = blocks
    if not heading.startswith('# ') or not sections:
        raise ValueError('隐私政策缺少标题或正文')
    title = heading[2:]
    body = [f'<h1>{title}</h1>', f'<p class="meta">{dates}</p>',
            f'<p class="intro">{intro}</p>', f'<div class="summary">{summary}</div>']
    links = []
    for block in sections:
        block = re.sub(r'\[([^\]]+)\]\((https://[^\s"<>\)]+)\)', r'<a href="\2">\1</a>', block)
        block = re.sub(r'\*\*([^*]+)\*\*', r'<strong>\1</strong>', block)
        if block.startswith('## '):
            anchor = f'section-{len(links) + 1}'
            label = re.sub(r'^(?:[一二三四五六七八九十]+、|[0-9]+[.] )', '', block[3:])
            links.append(f'<li><a href="#{anchor}">{label}</a></li>')
            body.append(f'<h2 id="{anchor}">{block[3:]}</h2>')
        elif block.startswith('- '):
            body.append('<ul>')
            for line in block.splitlines():
                if not line.startswith('- '):
                    raise ValueError('隐私政策列表格式不正确')
                body.append(f'<li>{line[2:]}</li>')
            body.append('</ul>')
        else:
            body.append(f'<p>{block}</p>')
    toc = f'<ol>{"".join(links)}</ol>'
    mobile = f'<details class="policy-menu"><summary>{contents}</summary>{toc}</details>'
    body.insert(2, mobile)
    article = '\n'.join(body)
    return f'''<div class="wrap policy">
    <aside aria-label="{contents}"><strong>{contents}</strong>{toc}</aside>
    <article>{article}</article>
  </div>'''
