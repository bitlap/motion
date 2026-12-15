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


pages = list(OUT.rglob('index.html'))
assert len(pages) == 2
for path in pages:
    page = Page(path)
    ids = [a['id'] for _, a in page.nodes if 'id' in a]
    assert len(set(ids)) == len(ids), f'{path}: 重复 ID'
    lang = 'en' if path.parent.name == 'en' else 'zh-CN'
    assert page.select('html', lang=lang)
    assert len(page.select('h1')) == 1
    canonical = page.select('link', rel='canonical')[0]['href']
    assert canonical.startswith('https://')
    alternates = page.select('link', rel='alternate')
    assert {a['hreflang'] for a in alternates} == {'zh-CN', 'en', 'x-default'}
    assert any(a['hreflang'] == lang and a['href'] == canonical for a in alternates)
    assert len(page.select('a', **{'aria-current': 'page'})) == 1
    assert page.select('script') == [{}]
    for code, destination in [('zh-CN', OUT), ('en', OUT / 'en')]:
        switch, = page.select('a', hreflang=code)
        target = urlsplit(switch['href'])
        assert (path.parent / target.path).resolve() == destination
        assert target.query == ('lang=zh-CN' if code == 'zh-CN' else '')
        assert (switch.get('aria-current') == 'page') == (code == lang)
    assert page.select('meta', name='description')[0]['content'].strip()
    assert len(page.select('details', name='features')) == 3
    assert sum('open' in a for a in page.select('details')) == 1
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
                assert url.fragment in ids, value
    links = {a['href'] for a in page.select('a')}
    assert 'https://github.com/bitlap/motion/releases/latest' in links
    assert not any('testflight.apple.com/join/' in link for link in links)
    assert not any('/releases/download/v' in link for link in links), '下载入口不能固定到过期版本'
    print(f'通过：{path.relative_to(OUT)}，语言、资源、链接与下载入口')
assert len(ET.parse(OUT / 'sitemap.xml').getroot()) == 2
allowed = {'.html', '.css', '.jpg', '.png', '.xml', '.txt'}
for path in OUT.rglob('*'):
    if path.is_file():
        assert path.name == '.nojekyll' or path.suffix in allowed, path
        assert not path.is_symlink()
assert sum(p.stat().st_size for p in OUT.rglob('*') if p.is_file()) < 1024 * 1024
print('通过：站点小于 1 MiB，仅包含公开页面与演示图片。')
