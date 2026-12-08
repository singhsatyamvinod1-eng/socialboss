import pytest

from test_comment_history import POST, fixture
from linkedin_automation.errors import WorkflowError


def followup_fixture(page):
    inspector = fixture(page)
    inspector.open()
    html = page.content().replace('<time>1h</time>', '<time datetime="2026-10-07T09:00:00Z">1h</time>')
    html = html.replace('<button>Reply</button>', '''<button onclick="document.querySelector('textarea').value='@'+this.parentElement.querySelector('a').getAttribute('href').split('/')[1]">Reply</button>''')
    html = html.replace('</main>', '''<button id="submit" onclick="submitReply()">Post</button></main>
      <script>window.sends=0;function submitReply(){window.sends++;
        const row=document.createElement('div');
        row.innerHTML='<a href="/me/">me</a><span dir="auto"></span><a href="/p/fixture/c/789/"><time datetime="2026-10-07T10:00:00Z">now</time></a><button>Reply</button>';
        row.querySelector('span').textContent=document.querySelector('textarea').value;
        document.querySelector('#replies').append(row);document.querySelector('textarea').value='';}</script>''')
    page.unroute('https://www.instagram.com/p/fixture/**')
    page.route('https://www.instagram.com/p/fixture/**', lambda route: route.fulfill(content_type='text/html', body=html))
    return inspector


def test_followup_matches_thread_and_verifies_exact_new_comment(page):
    inspector = followup_fixture(page)
    incoming = inspector.check()['followupReplies']
    assert [reply['platformCommentId'] for reply in incoming] == ['456']
    result = inspector.followup(incoming[0], 'Glad that helped with your question.', 'me')
    assert result['status'] == 'confirmed'
    assert result['sentComment']['platformCommentId'] == '789'
    assert page.evaluate('window.sends') == 1
    assert page.get_by_text('Unrelated', exact=True).is_visible()


def test_changed_response_wrong_account_and_own_response_do_not_submit(page):
    inspector = followup_fixture(page)
    target = inspector.check()['followupReplies'][0]
    with pytest.raises(WorkflowError, match='configured account'):
        inspector.followup(target, 'A follow-up.', 'someone_else')
    with pytest.raises(WorkflowError, match='no longer uniquely visible'):
        inspector.followup({**target, 'text': 'Changed response'}, 'A follow-up.', 'me')
    assert page.evaluate('window.sends') == 0


def test_unrelated_neighbor_mention_is_not_a_followup_candidate(page):
    inspector = followup_fixture(page)
    inspector.open()
    html = page.content().replace('<p>Unrelated</p>', '<span dir="auto">@me Neighboring thread</span><a href="/p/fixture/c/900/"><time datetime="2026-10-07T09:00:00Z">now</time></a>')
    page.unroute('https://www.instagram.com/p/fixture/**')
    page.route('https://www.instagram.com/p/fixture/**', lambda route: route.fulfill(content_type='text/html', body=html))
    assert [reply['platformCommentId'] for reply in inspector.check()['followupReplies']] == ['456']


def test_missing_reply_timestamp_is_read_only_and_never_eligible(page):
    inspector = fixture(page)
    assert inspector.check()['followupReplies'] == []


def test_response_to_our_nested_feed_reply_stays_in_original_parent_thread(page):
    inspector = fixture(page, author='parent', body='Original comment', reply='@parent Thanks!')
    inspector.open()
    parent = next(item for item in inspector.adapter.scan()['comments'] if item['author'] == 'parent')
    inspector.entry.update(parent=parent, reference=dict(platformCommentId='456', author='me'))
    html = page.content().replace('<a href="/alice/">Alice</a>', '<a href="/me/">me</a>')
    response = '''<div><a href="/alice/">alice</a><span dir="auto">@me Could you explain further?</span>
        <a href="/p/fixture/c/900/"><time datetime="2026-10-07T10:00:00Z">now</time></a><button>Reply</button></div>'''
    html = html.replace('</div></div></section>', '</div>' + response + '</div></section>')
    page.unroute('https://www.instagram.com/p/fixture/**')
    page.route('https://www.instagram.com/p/fixture/**', lambda route: route.fulfill(content_type='text/html', body=html))
    result = inspector.check()
    assert result['reference']['platformCommentId'] == '456'
    assert [reply['platformCommentId'] for reply in result['followupReplies']] == ['900']
