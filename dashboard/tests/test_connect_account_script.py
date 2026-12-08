"""Exercise the real terminal helper with a stub browser runner; no account access."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
shell = Path('C:/Program Files/Git/bin/bash.exe') if os.name == 'nt' else Path('/bin/sh')
artifacts = ROOT / 'dashboard' / 'test-artifacts'
artifacts.mkdir(exist_ok=True)
with tempfile.TemporaryDirectory(prefix='connect-script-', dir=artifacts) as tmp:
    root = Path(tmp)
    (root / 'scripts').mkdir()
    source = ROOT / 'scripts' / 'connect-account.sh'
    script = root / 'scripts' / source.name
    script.write_text(source.read_text(), encoding='utf-8', newline='\n')
    runner = root / 'linkedin-automation' / '.venv' / 'bin' / 'python'
    runner.parent.mkdir(parents=True)
    runner.write_text('#!/bin/sh\nprintf "%s\\n" "$@"\n', encoding='utf-8', newline='\n')
    runner.chmod(0o700)

    def run(*args, display=':fixture'):
        return subprocess.run([str(shell), str(script), *args], env={**os.environ, 'DISPLAY': display},
                              capture_output=True, text=True, check=False)

    for account in ['x', 'linkedin']:
        normal = run(account)
        assert normal.returncode == 0, normal.stderr
        assert '--fresh-login' not in normal.stdout.splitlines()
        fresh = run(account, '--fresh')
        assert fresh.returncode == 0, fresh.stderr
        assert fresh.stdout.splitlines().count('--fresh-login') == 1
        if account == 'x':
            assert '--x-expected-handle\nIdsspl_pvt\n' in fresh.stdout
    for args in [('x', '--unknown'), ('x', '--fresh', 'extra'), ('instagram', '--fresh'), ('bad',)]:
        failed = run(*args)
        assert failed.returncode == 2, (args, failed.stdout, failed.stderr)
        assert not failed.stdout
    no_display = run('x', '--fresh', display='')
    assert no_display.returncode == 1
    assert 'X11 forwarding' in no_display.stderr
print('PASS: fresh sign-in flag, official X identity, normal login, argument validation and missing display.')
