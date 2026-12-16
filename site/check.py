"""检查生成站点的链接、资源、语言元数据和发布边界。"""
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'dist-site'


class Page(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.path = path
        self.nodes = []
        self.feed(path.read_text(encoding='utf-8'))

    def handle_starttag(self, tag, attrs):
        self.nodes.append((tag, dict(attrs)))

    def select(self, tag, **attrs):
        return [a for t, a in self.nodes if t == tag and all(a.get(k) == v for k, v in attrs.items())]


pages = {'index.html': 'zh-CN', 'en/index.html': 'en',
         'privacy/index.html': 'zh-CN', 'privacy/en.html': 'en'}
assert {p.relative_to(OUT).as_posix() for p in OUT.rglob('*.html')} == set(pages)
canonicals = set()
for filename, lang in pages.items():
    path = OUT / filename
    privacy = filename.startswith('privacy/')
    page = Page(path)
    ids = [a['id'] for _, a in page.nodes if 'id' in a]
    assert len(set(ids)) == len(ids), f'{path}: 重复 ID'
    assert page.select('html', lang=lang)
    assert len(page.select('h1')) == 1
    canonical = page.select('link', rel='canonical')[0]['href']
    assert canonical.startswith('https://')
    canonicals.add(canonical)
    alternates = page.select('link', rel='alternate')
    assert {a['hreflang'] for a in alternates} == {'zh-CN', 'en', 'x-default'}
    assert any(a['hreflang'] == lang and a['href'] == canonical for a in alternates)
    assert len(page.select('a', **{'aria-current': 'page'})) == 1
    assert page.select('meta', name='description')[0]['content'].strip()
    links = {a['href'] for a in page.select('a')}
    style, = page.select('link', rel='stylesheet')
    assert (path.parent / style['href']).resolve() == OUT / 'style.css'
    assert page.select('a', **{'class': 'brand'}) and page.select('footer')
    if privacy:
        assert not page.select('script') and not page.select('meta', **{'http-equiv': 'refresh'})
        assert canonical.endswith('/privacy/' + ('en.html' if lang == 'en' else ''))
        assert len(page.select('h2')) >= 9 and len(page.select('li')) >= 3
        assert page.select('p', **{'class': 'meta'}) and page.select('div', **{'class': 'summary'})
        assert 'https://github.com/bitlap/motion/issues' in links
        sections = ['#' + h['id'] for h in page.select('h2')]
        assert page.select('aside') and page.select('details', **{'class': 'policy-menu'})
        assert [a['href'] for a in page.select('a') if a['href'].startswith('#section-')] == sections * 2
    else:
        assert page.select('script') == [{}]
        media = OUT / 'media'
        folder = media / 'en' if lang == 'en' else media
        images = {(path.parent / a['src']).resolve() for a in page.select('img')}
        expected = {'desktop-document.jpg', 'desktop-database.jpg', 'desktop-whiteboard.jpg', 'iphone-document.png'}
        assert images == {media / 'icon.png'} | {folder / name for name in expected}
        base = canonical.removesuffix('en/') if lang == 'en' else canonical
        preview = (folder / 'desktop-database.jpg').relative_to(OUT).as_posix()
        assert page.select('meta', property='og:image')[0]['content'] == base + preview
        if lang == 'en':
            for name in expected:
                assert (folder / name).read_bytes() != (media / name).read_bytes(), f'英文页误用中文截图：{name}'
        assert len(page.select('details', name='features')) == 3
        assert sum('open' in a for a in page.select('details')) == 1
        assert ('../privacy/en.html' if lang == 'en' else './privacy/') in links
        assert 'https://github.com/bitlap/motion/releases/latest' in links
    for code, destination in [('zh-CN', OUT), ('en', OUT / 'en')]:
        switch, = page.select('a', hreflang=code)
        target = urlsplit(switch['href'])
        if privacy:
            destination = OUT / 'privacy' / ('en.html' if code == 'en' else '')
        assert (path.parent / target.path).resolve() == destination
        assert target.query == ('lang=zh-CN' if code == 'zh-CN' and not privacy else '')
        assert (switch.get('aria-current') == 'page') == (code == lang)
    for tag, attrs in page.nodes:
        if tag == 'img':
            assert 'alt' in attrs and attrs.get('width') and attrs.get('height')
        for attr in ('href', 'src'):
            value = attrs.get(attr)
            if not value:
                continue
            url = urlsplit(value)
            if url.scheme:
                assert url.scheme == 'https', value
                continue
            target = (path.parent / unquote(url.path)).resolve() if url.path else path
            assert target.is_relative_to(OUT), value
            if target.is_dir():
                target /= 'index.html'
            assert target.is_file(), f'{path}: 缺少资源 {value}'
            if url.fragment:
                assert any(a.get('id') == url.fragment for _, a in Page(target).nodes), value
    assert not any('testflight.apple.com/join/' in link for link in links)
    assert not any('/releases/download/v' in link for link in links), '下载入口不能固定到过期版本'
    print(f'通过：{path.relative_to(OUT)}，语言、资源、链接与下载入口')
sitemap = ET.parse(OUT / 'sitemap.xml').getroot()
assert len(sitemap) == len(pages) and {loc.text for loc in sitemap.findall('.//{*}loc')} == canonicals
public_texts = {OUT / 'privacy' / name for name in ('PRIVACY.md', 'PRIVACY.en.md')}
for path in public_texts:
    assert path.read_bytes() == (ROOT / 'site' / 'privacy' / path.name).read_bytes()
allowed = {'.html', '.css', '.jpg', '.png', '.xml', '.txt'}
for path in OUT.rglob('*'):
    if path.is_file():
        assert path.name == '.nojekyll' or path in public_texts or path.suffix in allowed, path
        assert not path.is_symlink()
assert sum(p.stat().st_size for p in OUT.rglob('*') if p.is_file()) < 1024 * 1024
print('通过：站点小于 1 MiB，仅包含公开页面与演示图片。')
