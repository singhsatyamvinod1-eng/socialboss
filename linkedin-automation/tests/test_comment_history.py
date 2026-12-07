# ruff: noqa: E501
import pytest

from linkedin_automation.comment_history_cli import CommentInspector
from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.instagram_comments import count_value, matches_body

POST = 'https://www.instagram.com/p/fixture/'


def fixture(page, *, author='me', likes='3 likes', reply='@me Thank you!', body='Thanks!', include_options=True,
            view_replies='View replies (1)', hide_replies='Hide replies (1)', wrappers=0):
    html = f'''<a href="/me/"><img alt="me's profile picture" width="30" height="30"></a>
      <main><section data-socialboss-thread>{'<div>' * wrappers}<div id="owned"><a href="/{author}/">{author}</a>
      <span dir="auto">{body}</span><a href="{POST}c/123/"><time datetime="2026-10-07T08:00:00Z">2h</time></a>
      <button>{likes}</button><button>Reply</button>
      {'<button aria-label="Comment Options" onclick="openMenu()">Options</button>' if include_options else ''}</div>{'</div>' * wrappers}
      <button onclick="document.querySelector('#replies').hidden=false;this.innerText='{hide_replies}'">{view_replies}</button>
      <div id="replies" hidden><div><a href="/alice/">Alice</a><span dir="auto">{reply}</span>
      <a href="{POST}c/456/"><time>1h</time></a><button>Reply</button></div></div></section>
      <div><a href="/other/">Other</a><p>Unrelated</p><button>Reply</button><button>999 likes</button></div>
      <textarea aria-label="Add a comment"></textarea></main>
      <script>window.deletes=0;function openMenu(){{const dialog=document.createElement('div');dialog.role='dialog';
      dialog.innerHTML='<button onclick="window.deletes++;document.querySelector(\\\'#owned\\\').remove();this.parentElement.remove()">Delete</button>';
      document.body.append(dialog);}}</script>'''
    page.route('https://www.instagram.com/p/fixture/**', lambda route: route.fulfill(content_type='text/html; charset=utf-8', body=html))
    entry = dict(post=dict(platform='instagram', postUrl=POST, text='Caption'), text='Thanks!',
                 createdAt='2026-10-07T08:00:00Z', reference=dict(platformCommentId='123', author='me'), parent=None)
    return CommentInspector(page, entry)


def test_counts_identity_and_loaded_replies_are_scoped_to_our_comment(page):
    inspector = fixture(page)
    result = inspector.check()
    assert result['reference']['platformCommentId'] == '123'
    assert result['likes'] == 3
    assert result['replyCount'] == 1
    assert [reply['author'] for reply in result['replies']] == ['Alice']
    assert result['partial']
    assert page.evaluate('window.deletes') == 0


@pytest.mark.parametrize('view,hide', [('View replies (1)', 'Hide replies (1)'),
                                     ('View all 1 replies', 'Hide all replies')])
@pytest.mark.parametrize('wrappers', [0, 3])
def test_saved_nested_reply_is_found_after_expanding_its_parent(page, view, hide, wrappers):
    inspector = fixture(page, author='parent', body='Original comment', reply='@parent Thanks!',
                        view_replies=view, hide_replies=hide, wrappers=wrappers)
    inspector.open()
    parent = next(c for c in inspector.adapter.scan()['comments'] if c['author'] == 'parent')
    # A saved outgoing reply starts hidden; another unrelated comment must stay untouched.
    inspector.entry.update(parent=parent, reference=dict(platformCommentId='456', author='me'))
    page.unroute('https://www.instagram.com/p/fixture/**')
    html = page.content().replace('href="/alice/">Alice', 'href="/me/">me')
    page.route('https://www.instagram.com/p/fixture/**', lambda route: route.fulfill(
        content_type='text/html; charset=utf-8', body=html))
    result = inspector.verify_identity()
    assert result['reference']['platformCommentId'] == '456'
    assert result['reference']['author'] == 'me'
    assert page.get_by_text('@parent Thanks!', exact=True).is_visible()
    assert page.get_by_text('Unrelated', exact=True).is_visible()
    assert page.evaluate('window.deletes') == 0


def test_new_thread_control_collects_loaded_replies_without_inventing_total(page):
    inspector = fixture(page, view_replies='View all 1 replies', hide_replies='Hide all replies')
    result = inspector.check()
    assert [reply['author'] for reply in result['replies']] == ['Alice']
    assert result['replyCount'] is None  # Expanded control no longer displays a total.
    assert result['partial']


def test_search_never_expands_a_neighboring_comments_thread(page):
    inspector = fixture(page, author='parent', body='Original comment', wrappers=3)
    inspector.open()
    parent = next(c for c in inspector.adapter.scan()['comments'] if c['author'] == 'parent')
    inspector.entry.update(parent=parent, reference=dict(platformCommentId='456', author='me'))
    html = page.content()
    html = html.replace('<main>', '<main><div id="feed-comments">')
    html = html.replace('<textarea', '</div><textarea')
    html = html.replace('>View replies (1)</button>', '>No thread</button>')
    html = html.replace('<p>Unrelated</p>', '<p>Unrelated</p><button onclick="window.wrongExpansion=1">View all 1 replies</button>')
    page.unroute('https://www.instagram.com/p/fixture/**')
    page.route('https://www.instagram.com/p/fixture/**', lambda route: route.fulfill(
        content_type='text/html; charset=utf-8', body=html))
    with pytest.raises(WorkflowError, match='not located'):
        inspector.verify_identity()
    assert page.evaluate('window.wrongExpansion || 0') == 0
    assert page.evaluate('window.deletes') == 0


def test_delete_only_verified_owned_comment_once(page):
    inspector = fixture(page)
    assert inspector.delete()['status'] == 'confirmed'
    assert page.evaluate('window.deletes') == 1
    assert page.get_by_text('Unrelated', exact=True).is_visible()


def test_other_authors_and_changed_text_never_reach_delete(page):
    inspector = fixture(page, author='someone_else')
    with pytest.raises(WorkflowError):
        inspector.delete()
    assert page.evaluate('window.deletes') == 0
    page.unroute('https://www.instagram.com/p/fixture/**')
    inspector = fixture(page, body='Different comment')
    with pytest.raises(WorkflowError):
        inspector.delete()
    assert page.evaluate('window.deletes') == 0


def test_account_mismatch_and_missing_comment_id_block_deletion(page):
    inspector = fixture(page)
    inspector.entry['reference']['author'] = 'another_account'
    with pytest.raises(WorkflowError, match='different saved'):
        inspector.delete()
    assert page.evaluate('window.deletes') == 0
    inspector.entry['reference'] = None
    with pytest.raises(WorkflowError, match='exact comment identity'):
        inspector.delete()


def test_reply_to_reply_only_reports_mentions_in_its_thread(page):
    inspector = fixture(page, reply='Talking to someone else')
    inspector.entry['parent'] = dict(authorUrl='/parent/')
    result = inspector.check()
    assert result['replyCount'] is None and result['replies'] == []


def test_unknown_like_count_remains_unknown_and_count_formats_are_supported(page):
    inspector = fixture(page, likes='Like')
    assert inspector.check()['likes'] is None
    assert count_value('1,234') == 1234
    assert count_value('1.2k') == 1200
    assert count_value('hidden') is None
    assert matches_body('@alice Thanks!', 'Thanks!', dict(authorUrl='/alice/'))


def test_preparing_delete_never_submits(page):
    inspector = fixture(page)
    assert inspector.delete(prepare_only=True)['status'] == 'prepared'
    assert not inspector.submitted
    assert page.evaluate('window.deletes') == 0


def test_verify_recovers_exact_owned_comment_without_opening_delete_menu(page):
    inspector = fixture(page)
    inspector.entry['reference'] = None
    result = inspector.verify_identity()
    assert result['status'] == 'found'
    assert result['reference']['platformCommentId'] == '123'
    assert result['reference']['author'] == 'me'
    assert page.get_by_role('button', name='Delete', exact=True).count() == 0
    assert page.evaluate('window.deletes') == 0


def test_verify_does_not_recover_a_comment_from_a_different_send_time(page):
    inspector = fixture(page)
    inspector.entry.update(reference=None, createdAt='2026-10-08T08:00:00Z')
    with pytest.raises(WorkflowError, match='not located'):
        inspector.verify_identity()
    assert page.evaluate('window.deletes') == 0
