"""Read the X profile and recover an uncertain publication without clicking Post."""

import argparse
import json
from pathlib import Path
from uuid import uuid4

from linkedin_automation.browser import browser_page
from linkedin_automation.config import Settings
from linkedin_automation.pages.x_publication import check_profile
from linkedin_automation.post import ImagePost, PublicationRecord


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--post-file', type=Path, required=True)
    parser.add_argument('--profile-dir', type=Path, required=True)
    parser.add_argument('--result-file', type=Path, required=True)
    parser.add_argument('--prepare-retry', action='store_true')
    args = parser.parse_args()
    post = ImagePost.from_file(args.post_file)
    receipt = PublicationRecord(args.profile_dir, post)
    result = {'status': 'inconclusive'}
    try:
        saved = json.loads(receipt.path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        saved = {}
    if saved.get('status') == 'published' and saved.get('post_url'):
        result = saved
    elif saved.get('status') == 'pending':
        settings = Settings(args.profile_dir, platform='x', headless=True, channel='chrome')
        with browser_page(settings, save_session=False) as page:
            result = check_profile(page, post, saved.get('attempted_at'))
        if json.loads(receipt.path.read_text(encoding='utf-8')) != saved:
            result = {'status': 'inconclusive'}
        elif result['status'] == 'published':
            receipt.complete(result['post_url'], published_at=result['published_at'])
        elif result['status'] == 'not_found' and args.prepare_retry:
            # Preserve the original pending receipt. The dashboard returns to Draft and
            # requires a separate, explicit Publish now action for another attempt.
            archived = receipt.path.with_name(f'{receipt.path.stem}.previous-{uuid4().hex}.json')
            receipt.path.rename(archived)
            result = {'status': 'retry_prepared'}
    temporary = args.result_file.with_suffix('.tmp')
    temporary.write_text(json.dumps(result), encoding='utf-8')
    temporary.replace(args.result_file)


if __name__ == '__main__':
    main()
