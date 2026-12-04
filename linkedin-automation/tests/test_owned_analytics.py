import base64

from linkedin_automation.owned_analytics_cli import facebook_insights, facebook_post_id, instagram_insights, linkedin_row


def test_instagram_insights_exclude_facebook_crosspost():
    body = 'Views\nViews\n43\nViewers\n17\nLikes\n2\nComments\n0\nExternal link taps\n0\nFacebook\nViews\n999\nComments\n6'
    assert instagram_insights(body) == {'views': 43, 'membersReached': 17,
                                        'likes': 2, 'comments': 0, 'clicks': 0}


def test_linkedin_reactions_are_not_likes():
    cells = ['IDSSPL update\nPosted by Satyam Singh 12/2/2026', 'Image', 'All followers',
             '28', '-', '0', '0%', '1', '0', '0', '-', '3.57%']
    item = linkedin_row(cells, 'https://www.linkedin.com/company/112565186/admin/post-analytics/urn:li:activity:7533751558300123138/')
    assert item['metrics']['impressions'] == 28
    assert item['metrics']['reactions'] == 1
    assert item['metrics']['engagementRate'] == 3.57
    assert 'likes' not in item['metrics']


def test_facebook_insights_are_page_specific():
    native = 'Post insights\nViews over time\ufeff\nViews\n5\nViewers\n3\nReactions\n0\nClicks\n0\nComments\n0'
    assert facebook_insights(native) == {'views': 5, 'membersReached': 3,
                                         'reactions': 0, 'comments': 0, 'clicks': 0}
    crosspost = 'Crossposted post insights\nFacebook views\n4\nInstagram views\n99\nInteractions\n12'
    result = facebook_insights(crosspost)
    assert result['views'] == 4
    assert result['reactions'] is None


def test_facebook_insight_id_must_belong_to_idsspl_page():
    def url(value):
        return 'https://www.facebook.com/content/insights/?content_id=' + base64.b64encode(value.encode()).decode()
    assert facebook_post_id(url('S:_I61575769619021:122140133144858987:122140133144858987')) == '122140133144858987'
    assert facebook_post_id(url('S:_I123:122140133144858987:122140133144858987')) is None
