"""从两份政策正文生成可独立发布的页面，官网与旧地址使用完全相同的文件。"""
import re
import shutil
from html import escape
from pathlib import Path

SOURCE = Path(__file__).parent / 'privacy'
POLICIES = {
    'zh-CN': ('PRIVACY.md', '', '了解 Motion 如何处理本地资料、可选云同步、第三方服务，以及如何管理和删除数据。'),
    'en': ('PRIVACY.en.md', 'en.html', 'Learn how Motion handles local data, optional cloud sync, third-party services, and your choices for managing and deleting data.'),
}


def render_body(text):
    # 仅使用现有政策的标题、段落、列表、加粗和 HTTPS 链接。原始 HTML 按文本处理。
    blocks = re.split(r'\n{2,}', escape(text.strip(), quote=False))
    heading, dates, intro, summary, *sections = blocks
    if not heading.startswith('# ') or not sections:
        raise ValueError('隐私政策缺少标题或正文')
    title = heading[2:]
    body = [f'<h1>{title}</h1>', f'<p class="meta">{dates}</p>',
            f'<p class="intro">{intro}</p>', f'<div class="summary">{summary}</div>']
    for block in sections:
        block = re.sub(r'\[([^\]]+)\]\((https://[^\s"<>\)]+)\)', r'<a href="\2">\1</a>', block)
        block = re.sub(r'\*\*([^*]+)\*\*', r'<strong>\1</strong>', block)
        if block.startswith('## '):
            body.append(f'<h2>{block[3:]}</h2>')
        elif block.startswith('- '):
            body.append('<ul>')
            for line in block.splitlines():
                if not line.startswith('- '):
                    raise ValueError('隐私政策列表格式不正确')
                body.append(f'<li>{line[2:]}</li>')
            body.append('</ul>')
        else:
            body.append(f'<p>{block}</p>')
    return title, '\n'.join(body)


def build_privacy(base, out):
    out.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(SOURCE / 'styles.css', out / 'styles.css')
    urls = {lang: base + 'privacy/' + path for lang, (_, path, _) in POLICIES.items()}
    for lang, (filename, path, description) in POLICIES.items():
        shutil.copyfile(SOURCE / filename, out / filename)
        title, body = render_body((SOURCE / filename).read_text(encoding='utf-8'))
        zh = lang == 'zh-CN'
        home = base + ('?lang=zh-CN' if zh else 'en/')
        current = ' aria-current="page"'
        html = f'''<!doctype html>
<html lang="{lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content="{description}">
<title>{title} · Motion</title>
<link rel="canonical" href="{urls[lang]}">
<link rel="alternate" hreflang="zh-CN" href="{urls['zh-CN']}">
<link rel="alternate" hreflang="en" href="{urls['en']}">
<link rel="alternate" hreflang="x-default" href="{urls['zh-CN']}">
<link rel="stylesheet" href="styles.css">
</head>
<body>
<header><a href="{home}">Motion</a><nav aria-label="{'语言切换' if zh else 'Language'}">
<a href="./" lang="zh-CN" hreflang="zh-CN"{current if zh else ''}>简体中文</a>
<a href="en.html" lang="en" hreflang="en"{'' if zh else current}>English</a>
</nav></header>
<main>
{body}
</main>
<footer>Motion · <a href="{home}">{'返回官网' if zh else 'Back to Motion'}</a> · <a href="https://github.com/bitlap/motion">GitHub</a></footer>
</body>
</html>
'''
        (out / (path or 'index.html')).write_text(html, encoding='utf-8')
    return urls.values()
