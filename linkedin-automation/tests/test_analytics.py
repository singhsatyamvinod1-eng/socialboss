from linkedin_automation.analytics_cli import count, inline_counts, linked_metrics


def test_linkedin_native_counts_preserve_zeros_and_do_not_relabel_reactions_as_likes():
    lines = ['Discovery', '1,234', 'Impressions', '80%', '1 006', 'Members reached',
             'Engagement', 'Social engagements', 'Reactions', '19', 'Comments', '0',
             'Link clicks', '14', 'Top demographics', 'Comments', '44']
    assert linked_metrics(lines) == dict(impressions=1234, membersReached=1006,
                                         comments=0, likes=None, clicks=14)
    assert linked_metrics(['Engagement', 'Reactions', '0'])['likes'] == 0


def test_exact_counters_ignore_rounding_and_disagreement():
    assert count('1.2K') is None
    assert count('0') == 0
    assert inline_counts(['2 replies, 1,240 likes, 9,991 views'], 'likes?') == 1240
    assert inline_counts(['2 likes', '3 likes'], 'likes?') is None
