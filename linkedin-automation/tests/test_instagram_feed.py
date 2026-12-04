import base64

import pytest

from linkedin_automation.config import Settings
from linkedin_automation.engagement_cli import EngagementPage
from linkedin_automation.errors import WorkflowError
from linkedin_automation.instagram_feed_cli import (
    canonical_post,
    capture_visual,
    collect_posts,
    open_hashtag,
    read_post,
    read_post_engagement,
    scan_feed,
    visible_count,
)
from linkedin_automation.pages.instagram_hashtags import (
    matching_hashtags,
    normalize_hashtags,
    require_hashtag_scope,
)


def test_post_links_are_canonical_and_reject_external_urls():
    assert canonical_post('https://www.instagram.com/user/p/ABC/?img_index=2') == 'https://www.instagram.com/p/ABC/'
    assert canonical_post('https://www.instagram.com/reel/ABC/') == 'https://www.instagram.com/reel/ABC/'
    for url in ['https://evil.test/p/ABC/', 'https://instagram.com.evil.test/p/ABC/',
                'http://instagram.com/p/ABC/', 'https://www.instagram.com/user/']:
        assert canonical_post(url) is None


def test_collect_scrolling_feed_limits_and_deduplicates(page, tmp_path):
    page.set_content('''<main><article><a href="https://www.instagram.com/p/first/">first</a>
        <a href="https://www.instagram.com/p/first/?img_index=2">duplicate</a></article></main>
        <aside><a href="https://www.instagram.com/p/aside/">suggestion</a></aside>
        <script>window.addEventListener('wheel',()=>{
        if(document.querySelectorAll('article').length===1)
        document.querySelector('main').insertAdjacentHTML('beforeend',
        '<article><a href="https://www.instagram.com/p/second/">second</a></article>');});</script>''')
    assert collect_posts(page, 2, tmp_path / 'stop') == [
        'https://www.instagram.com/p/first/', 'https://www.instagram.com/p/second/']
    (tmp_path / 'stop').touch()
    assert collect_posts(page, 2, tmp_path / 'stop') == []


def test_reads_first_unique_comment_and_caption(page):
    page.route('https://www.instagram.com/p/fixture/', lambda route: route.fulfill(
        content_type='text/html; charset=utf-8', body='''
        <main><h1>Dance practice</h1><div><a href="/alice/">Alice</a>
        <span dir="auto">Ahh sad this went off beat 😂</span>
        <time>2d</time><button>Reply</button></div>
        <textarea aria-label="Add a comment…"></textarea><button>Post</button></main>'''))
    result = read_post(page, 'https://www.instagram.com/p/fixture/')
    assert result['post']['text'] == 'Dance practice'
    assert result['target']['text'] == 'Ahh sad this went off beat 😂'
    assert result['target']['authorUrl'] == '/alice/'
    assert result['comments'][0] == result['target']
    assert result['images'] == []
    assert result['visualContext'] == {'kind': 'none', 'imageCount': 0}
    assert result['post']['engagement'] == {'likes': None, 'comments': None}


def test_visible_post_engagement_uses_post_action_row_not_comment_likes(page):
    page.set_content('''<main>
      <div><svg aria-label="Like"></svg><span role="button">900</span></div>
      <section><svg aria-label="Like"></svg><span role="button">1.2K</span>
        <svg aria-label="Comment"></svg><span role="button">23</span></section>
    </main>''')
    assert read_post_engagement(page.locator('main')) == {'likes': 1200, 'comments': 23}
    for source, expected in [('1,234', 1234), ('2.5K', 2500), ('3M', 3000000), ('hidden', None), ('1.2', None)]:
        assert visible_count(source) == expected


def test_wrong_instagram_reply_recipient_never_submits(page):
    page.set_content('''<main><div><a href="/alice/">Alice</a><p>Hello</p>
      <button onclick="document.querySelector('textarea').value='@bob '">Reply</button></div>
      <textarea aria-label="Add a comment…"></textarea>
      <button onclick="window.sent=true">Post</button></main>''')
    adapter = EngagementPage(page, {'platform': 'instagram'})
    adapter.root = page.locator('main')
    with pytest.raises(WorkflowError, match='recipient'):
        adapter.comment('Thanks!', adapter.scan()['comments'][0])
    assert not adapter.submitted
    assert page.evaluate('window.sent') is None


def test_current_instagram_wrapped_author_is_not_comment_text(page):
    page.set_content('''<main><div>
      <span dir="auto"><a href="/alice/"><span dir="auto">Alice</span></a></span>
      <span dir="auto"><time>2h</time></span><span dir="auto">Nice dance 😂</span>
      <button>Reply</button></div></main>''')
    adapter = EngagementPage(page, {'platform': 'instagram'})
    adapter.root = page.locator('main')
    assert adapter.scan()['comments'][0]['text'] == 'Nice dance 😂'


def test_capture_uses_post_image_not_avatar_or_suggestions(page):
    page.set_content('''<main><img id="avatar" width="40" height="40">
      <img id="offscreen" width="300" height="250" style="position:absolute;left:-1000px">
      <img id="post" width="300" height="250">
      <textarea aria-label="Add a comment"></textarea>
      <img id="suggestion" width="300" height="250"></main>''')
    page.evaluate("""()=>{
      const canvas=document.createElement('canvas');canvas.width=300;canvas.height=250;
      const context=canvas.getContext('2d');
      for(const [id,color] of [
        ['avatar','green'],['offscreen','blue'],['post','red'],['suggestion','blue']]){
        context.fillStyle=color;context.fillRect(0,0,300,250);
        document.getElementById(id).src=canvas.toDataURL();
      }
    }""")
    page.wait_for_function("[...document.images].every(e=>e.complete && e.naturalWidth>0)")
    adapter = EngagementPage(page, {'platform': 'instagram'})
    adapter.root = page.locator('main')
    visual = capture_visual(adapter)
    assert visual['visualContext'] == {'kind': 'photo', 'imageCount': 1}
    assert base64.b64decode(visual['images'][0]).startswith(b'\xff\xd8\xff')
    pixel = page.evaluate("""async image=>{
      const img=new Image();img.src='data:image/jpeg;base64,'+image;await img.decode();
      const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;
      const context=canvas.getContext('2d');context.drawImage(img,0,0);
      return [...context.getImageData(100,100,1,1).data];
    }""", visual['images'][0])
    assert pixel[0] > 200 and pixel[1] < 60 and pixel[2] < 60


def test_capture_never_uses_a_related_image_when_post_media_is_missing(page):
    page.set_content('''<main><textarea aria-label="Add a comment"></textarea>
      <img width="300" height="250"></main>''')
    page.locator('img').evaluate("""image=>{
      const canvas=document.createElement('canvas');canvas.width=300;canvas.height=250;
      image.src=canvas.toDataURL();
    }""")
    page.wait_for_function("document.images[0].complete")
    adapter = EngagementPage(page, {'platform': 'instagram'})
    adapter.root = page.locator('main')
    assert capture_visual(adapter)['images'] == []


def test_hashtag_scope_exact_matches_and_validation(page):
    assert normalize_hashtags(['#Dance', 'dance', 'Café']) == ['dance', 'café']
    assert matching_hashtags('Beautiful #Dance! #fitness', ['dance', 'fitness']) == [
        'dance', 'fitness'
    ]
    assert matching_hashtags('#dancer #dance_moves dance', ['dance']) == []
    assert normalize_hashtags(['#NBFC#IDSSPL', 'NBFC']) == ['nbfc', 'idsspl']
    assert normalize_hashtags(['dance'] * 40) == ['dance']
    assert len(normalize_hashtags([f'bank{i}' for i in range(19)])) == 19
    assert matching_hashtags('#NBFC#IDSSPL #NBFCsoftware', ['nbfc', 'idsspl']) == [
        'nbfc', 'idsspl'
    ]
    with pytest.raises(WorkflowError):
        normalize_hashtags([f'bank{i}' for i in range(31)])
    for tags in [None, [], ['#'], ['dance/path'], ['nice.tag']]:
        with pytest.raises(WorkflowError):
            normalize_hashtags(tags)
    page.set_content('<main><h1>Beautiful #Dance!</h1></main>')
    adapter = EngagementPage(page, {'platform': 'instagram'})
    adapter.root = page.locator('main')
    require_hashtag_scope(adapter, ['dance'])
    page.locator('h1').evaluate("e=>e.textContent='Caption changed #dancer'")
    with pytest.raises(WorkflowError, match='Nothing was submitted'):
        require_hashtag_scope(adapter, ['dance'])
    assert not adapter.submitted


def test_hashtag_scan_only_visits_selected_tag_results(page, tmp_path, monkeypatch):
    from linkedin_automation import instagram_feed_cli as module

    class Login:
        def __init__(self, *args):
            pass

        def open(self):
            pass

        def wait_until_ready(self):
            pass

    monkeypatch.setattr(module, 'InstagramLoginPage', Login)
    visited = []

    def route(request):
        visited.append(request.request.url)
        tag = 'dance' if '/dance/' in request.request.url else 'fitness'
        request.fulfill(content_type='text/html', body=(
            f'<main><a href="https://www.instagram.com/p/{tag}/">post</a></main>'
        ))

    page.route('https://www.instagram.com/explore/tags/**', route)
    monkeypatch.setattr(module, 'read_post', lambda page, url, allowed: {
        'post': {'platform': 'instagram', 'postUrl': url, 'text': '#dance'},
        'target': {'actionable': True}, 'comments': [], 'images': [],
    })
    items = scan_feed(page, Settings(tmp_path), 2, tmp_path / 'stop', ['dance', 'fitness'])
    assert visited == [
        'https://www.instagram.com/explore/tags/dance/',
        'https://www.instagram.com/explore/tags/fitness/',
    ]
    assert [item['sourceHashtag'] for item in items] == ['dance', 'fitness']
    assert items[0]['matchedHashtags'] == ['dance']
    with pytest.raises(WorkflowError):
        scan_feed(page, Settings(tmp_path), 1, tmp_path / 'stop', [])


def test_empty_selected_tag_is_skipped_without_leaving_the_scope(tmp_path, monkeypatch):
    from playwright.sync_api import TimeoutError as PlaywrightTimeout

    from linkedin_automation import instagram_feed_cli as module

    class Login:
        def __init__(self, *args):
            pass

        def open(self):
            pass

        def wait_until_ready(self):
            pass

    class Page:
        url = ''

    page = Page()
    visited = []

    def open_tag(page, tag):
        visited.append(tag)
        page.url = f'https://www.instagram.com/explore/tags/{tag}/'
        if tag == 'empty':
            raise PlaywrightTimeout('No post links')

    monkeypatch.setattr(module, 'InstagramLoginPage', Login)
    monkeypatch.setattr(module, 'open_hashtag', open_tag)
    monkeypatch.setattr(module, 'collect_posts', lambda *args: ['https://www.instagram.com/p/bank/'])
    monkeypatch.setattr(module, 'read_post', lambda *args: {
        'post': {'text': '#nbfc'}, 'target': None,
    })
    report = {}
    items = scan_feed(page, Settings(tmp_path), 1, tmp_path / 'stop', ['empty', 'nbfc'], report)
    assert visited == ['empty', 'nbfc']
    assert report['searchedHashtags'] == ['empty', 'nbfc']
    assert report['searchNotes'] == ['#empty: no posts loaded; skipped.']
    assert items[0]['matchedHashtags'] == ['nbfc']


def test_hashtag_search_redirect_must_preserve_the_selected_query(page):
    # Client navigation starts a fresh intercepted request; HTTP redirects otherwise
    # bypass Playwright's route interception for later URLs in the redirect chain.
    page.route('https://www.instagram.com/explore/tags/dance/', lambda route: route.fulfill(
        content_type='text/html', body=(
            '<script>location.replace("/explore/search/keyword/?q=%23dance")</script>'
        )
    ))
    page.route('https://www.instagram.com/explore/search/keyword/**', lambda route: route.fulfill(
        content_type='text/html', body='<main><a href="/p/fixture/">post</a></main>'
    ))
    open_hashtag(page, 'dance')
    assert page.url.endswith('q=%23dance')
    page.unroute('https://www.instagram.com/explore/tags/dance/')
    page.route('https://www.instagram.com/explore/tags/dance/', lambda route: route.fulfill(
        content_type='text/html', body=(
            '<script>location.replace("/explore/search/keyword/?q=%23unrelated")</script>'
        )
    ))
    with pytest.raises(WorkflowError, match='selected hashtag'):
        open_hashtag(page, 'dance')


def test_search_skips_keyword_only_results_and_looks_deeper_for_exact_caption_tags(page, tmp_path, monkeypatch):
    from linkedin_automation import instagram_feed_cli as module

    class Login:
        def __init__(self, *args):
            pass

        def open(self):
            pass

        def wait_until_ready(self):
            pass

    monkeypatch.setattr(module, 'InstagramLoginPage', Login)
    page.route('https://www.instagram.com/explore/tags/upi/', lambda route: route.fulfill(
        content_type='text/html', body='<main><a href="/p/keyword/">Keyword</a>'
        '<a href="/p/noComment/">No comments</a><a href="/p/exact/">Exact</a></main>'))
    captions = {'keyword': 'UPI payments #upipayments', 'noComment': 'New #UPI', 'exact': 'Payment discussion #UPI'}
    visited = []

    def read(page, url, allowed):
        slug = url.split('/')[-2]
        visited.append(slug)
        assert allowed == ['upi']
        return {'post': {'text': captions[slug]}, 'target': {'actionable': True} if slug != 'noComment' else None}

    monkeypatch.setattr(module, 'read_post', read)
    report = {}
    items = scan_feed(page, Settings(tmp_path), 1, tmp_path / 'stop', ['upi'], report)
    assert visited == ['keyword', 'noComment', 'exact']
    assert report['scannedPosts'] == 3 and report['matchingPosts'] == 2 and report['commentPosts'] == 1
    assert items[0]['target'] is None and items[0]['matchedHashtags'] == []
    assert items[-1]['target']['actionable'] and items[-1]['matchedHashtags'] == ['upi']
