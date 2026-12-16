"""生成独立于应用构建的静态产品官网，仅使用 Python 标准库。"""
import argparse
import json
import shutil
from html import escape
from pathlib import Path
from urllib.parse import urlsplit

from privacy import POLICIES, render_policy

ROOT = Path(__file__).resolve().parent.parent
HERE = ROOT / 'site'
OUT = ROOT / 'dist-site'
REPO = 'https://github.com/bitlap/motion'
DOCS = REPO + '/blob/master/docs/'
LANGS = {'zh-CN': ('', '中文'), 'en': ('en/', 'EN')}
SCENES = ('document', 'database', 'whiteboard')


def render(base, lang, raw, script, *, privacy=False):
    t = {key: escape(value) for key, value in raw.items()}
    folder, _ = LANGS[lang]
    root = '../' if privacy or folder else './'
    home = root + (folder or '?lang=zh-CN')
    product_link = home if privacy else ''
    paths = {code: 'privacy/' + POLICIES[code][1] if privacy else route
             for code, (route, _) in LANGS.items()}
    path = paths[lang]
    alternates = ''.join(f'<link rel="alternate" hreflang="{code}" href="{base}{route}">'
                         for code, route in paths.items())
    switches = ''.join(f'<a href="{root}{route or "?lang=zh-CN"}" lang="{code}" hreflang="{code}" '
                       f'{"aria-current=page" if code == lang else ""}>{LANGS[code][1]}</a>'
                       for code, route in paths.items())
    # 商店链接固定语言，无脚本也能完整阅读，首页仍按浏览器偏好选择语言。
    if privacy:
        language_script = ''
        title = t['policyTitle'] + ' · Motion'
        description = POLICIES[lang][2]
        image = 'icon.png'
        body = render_policy(lang, t['contents'])
        footer_link = f'<a href="#top">{t["backTop"]} ↑</a>'
    else:
        language_script = f'<script>{script}</script>'
        title, description = t['title'], t['description']
        image = folder + 'desktop-database.jpg'
        body = product(root, folder, t)
        footer_link = f'<a href="{root}privacy/{POLICIES[lang][1]}">{t["privacy"]}</a>'
    return f'''<!doctype html>
<html lang="{lang}"><head><meta charset="utf-8">
{language_script}
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>{title}</title><meta name="description" content="{description}">
<link rel="canonical" href="{base}{path}">{alternates}
<link rel="alternate" hreflang="x-default" href="{base}{paths['zh-CN']}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Motion">
<meta property="og:url" content="{base}{path}"><meta property="og:title" content="{title}">
<meta property="og:description" content="{description}"><meta property="og:image" content="{base}media/{image}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="{root}media/icon.png"><link rel="stylesheet" href="{root}style.css">
</head><body>
<a class="skip" href="#main">{t['skip']}</a>
<header class="wrap" id="top">
  <a class="brand" href="{home}" aria-label="Motion"><img src="{root}media/icon.png" width="40" height="40" alt="">Motion</a>
  <div class="header-links"><nav aria-label="Motion"><a href="{product_link}#features">{t['navFeatures']}</a><a href="{product_link}#download">{t['navDownload']}</a><a href="{DOCS}README.md">{t['navDocs']}</a></nav>
  <nav class="languages" aria-label="{t['languages']}">{switches}</nav></div>
</header>
<main id="main">
{body}
</main>
<footer class="wrap"><div><strong>Motion</strong><p>{t['footer']}</p><small>{t['footerDocs']}</small></div>
  <nav aria-label="Motion"><a href="{REPO}">GitHub</a><a href="{REPO}/issues">{t['issues']}</a>{footer_link}<a href="{REPO}/blob/master/LICENSE">GPL-3.0-only</a></nav>
</footer>
</body></html>'''


def product(root, folder, t):
    def screen(scene, device='desktop', eager=False):
        filename = f'{device}-{scene}.' + ('jpg' if device == 'desktop' else 'png')
        width, height = (1280, 720) if device == 'desktop' else (1206, 2622)
        loading = 'fetchpriority="high"' if eager else 'loading="lazy"'
        alt = t['desktopAlt' if device == 'desktop' else 'phoneAlt'] + t[scene]
        return f'<img src="{root}media/{folder}{filename}" alt="{alt}" width="{width}" height="{height}" {loading}>'

    features = ''.join(f'''<details name="features" {'open' if i == 1 else ''}>
      <summary><span class="number" aria-hidden="true">0{i + 1}</span>{t[scene]}</summary>
      <p>{t[scene + 'Info']}</p><div class="example"><div class="window">{screen(scene)}</div></div>
    </details>''' for i, scene in enumerate(SCENES))
    return f'''  <section class="hero wrap">
    <div><p class="eyebrow">{t['eyebrow']}</p>
      <h1>{t['headline']}<br><span>{t['accent']}</span></h1><p class="intro">{t['intro']}</p>
      <div class="actions"><a class="button" href="#download">{t['download']} <span aria-hidden="true">↗</span></a>
      <a class="text-link" href="{REPO}">{t['source']} <span aria-hidden="true">↗</span></a></div>
      <small>{t['availability']}</small>
    </div>
    <div class="art"><div class="window">{screen('database', eager=True)}</div>
      <div class="phone">{screen('document', 'iphone', eager=True)}</div><small class="art-caption">{t['preview']}</small>
    </div>
  </section>
  <section class="tour wrap" id="features">
    <div class="section-heading"><p class="eyebrow">{t['tourLabel']}</p><h2>{t['tourTitle']}</h2><p>{t['tourIntro']}</p></div>
    <div class="showcase">{features}</div><small class="image-note">{t['imageNote']}</small>
  </section>
  <section class="values wrap"><h2>{t['valuesTitle']}</h2>
    <div class="principles"><article><h3>{t['localTitle']}</h3><p>{t['localInfo']}</p></article>
      <article><h3>{t['syncTitle']}</h3><p>{t['syncInfo']}</p><a class="text-link" href="{DOCS}sync.md">{t['syncLink']} ↗</a></article>
      <article><h3>{t['openTitle']}</h3><p>{t['openInfo']}</p><a class="text-link" href="{REPO}/blob/master/LICENSE">{t['licenseLink']} ↗</a></article></div>
  </section>
  <section class="downloads" id="download"><div class="wrap">
    <div class="section-heading"><h2>{t['downloadTitle']}</h2><p>{t['downloadIntro']}</p></div>
    <div class="platforms">
      <article class="platform"><div><h3>macOS</h3><p>{t['macText']}</p></div><a href="{REPO}/releases/latest">{t['releaseLink']} ↗</a></article>
      <article class="platform"><div><h3>Windows</h3><p>{t['windowsText']}</p></div><a href="{REPO}/releases/latest">{t['releaseLink']} ↗</a></article>
      <article class="platform"><div><h3>Android</h3><p>{t['androidText']}</p></div><a href="{REPO}/releases/latest">{t['releaseLink']} ↗</a></article>
      <article class="platform"><div><h3>iOS</h3><p>{t['iosText']}</p></div><a href="{DOCS}ios.md">{t['testflight']} ↗</a></article>
    </div>
    <div class="download-notes"><p>{t['testflightNote']}</p><p>{t['downloadNote']}</p>
      <a class="text-link" href="{DOCS}android.md">{t['androidLink']} ↗</a> · <a class="text-link" href="{DOCS}macos-testflight.md">macOS TestFlight ↗</a></div>
  </div></section>
  <section class="help wrap"><h2>{t['helpTitle']}</h2><p>{t['helpInfo']}</p><a class="button" href="{DOCS}usage.md">{t['helpLink']} <span aria-hidden="true">↗</span></a></section>'''


def build(base):
    script = (HERE / 'language.js').read_text(encoding='utf-8')
    translations = json.loads((HERE / 'copy.json').read_text(encoding='utf-8'))
    if set(translations) != set(LANGS):
        raise ValueError('语言页面与翻译不一致')
    keys = set(translations['zh-CN'])
    for lang, values in translations.items():
        if set(values) != keys or any(not isinstance(v, str) or not v.strip() for v in values.values()):
            raise ValueError(f'{lang} 翻译缺失或为空')
    # 只清理专用生成目录，绝不将仓库或应用资料打包到官网。
    if OUT.exists():
        shutil.rmtree(OUT)
    media = OUT / 'media'
    media.mkdir(parents=True)
    shutil.copyfile(HERE / 'style.css', OUT / 'style.css')
    shutil.copyfile(ROOT / 'logo.png', media / 'icon.png')
    policy_dir = OUT / 'privacy'
    policy_dir.mkdir()
    pages = []
    for lang, (folder, _) in LANGS.items():
        localized = 'en-US' if lang == 'en' else ''
        (media / folder).mkdir(exist_ok=True)
        # 官网只发布实际展示的原图，其他手机截图用于 README 和商店。
        for filename in [f'desktop-{scene}.jpg' for scene in SCENES] + ['iphone-document.png']:
            platform = 'ios' if filename.startswith('iphone') else 'desktop'
            shutil.copyfile(ROOT / 'docs/images' / platform / localized / filename, media / folder / filename)
        source, route, _ = POLICIES[lang]
        shutil.copyfile(HERE / 'privacy' / source, policy_dir / source)
        for privacy, path in [(False, folder), (True, 'privacy/' + route)]:
            destination = OUT / (path + 'index.html' if not path or path.endswith('/') else path)
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_text(render(base, lang, translations[lang], script, privacy=privacy), encoding='utf-8')
            pages.append(base + path)
    urls = ''.join(f'<url><loc>{url}</loc></url>' for url in pages)
    (OUT / 'sitemap.xml').write_text(f'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{urls}</urlset>\n', encoding='utf-8')
    (OUT / 'robots.txt').write_text(f'User-agent: *\nAllow: /\nSitemap: {base}sitemap.xml\n', encoding='utf-8')
    (OUT / '.nojekyll').touch()
    print(f'已生成 {len(LANGS)} 种语言页面：{OUT}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base', default='https://bitlap.org/motion/')
    args = parser.parse_args()
    parsed = urlsplit(args.base)
    if parsed.scheme != 'https' or not parsed.hostname or parsed.query or parsed.fragment or parsed.username or parsed.password:
        parser.error('--base 必须是不带凭据、查询或片段的 HTTPS 官网根地址')
    build(escape(args.base.rstrip('/') + '/'))
