"""A4G handoff. Never stage, reset, merge or force push."""
import argparse
import os
from pathlib import Path
import re
import subprocess as sp
import tempfile
from check_secrets import findings

ROOT = Path(__file__).resolve().parents[1]
TASKS = ROOT / 'docs/handoff/tasks'
BRANCH = 'release/unified-state-space'
REF = 'refs/heads/' + BRANCH


def git(*args, binary=False):
    data = sp.check_output(['git', '-c', 'core.quotePath=false', *args], cwd=ROOT,
                           env=dict(os.environ, GIT_TERMINAL_PROMPT='0'))
    return data if binary else data.decode().strip()


def resume():
    print(git('status', '-sb'), '\n↑ 上游仅为本机缓存')
    print(git('log', '-5', '--format=%h %cs %s'))
    print((ROOT / 'PROJECT_STATE.md').read_text()[:550])
    for path in sorted(TASKS.glob('*.md')):
        print(path.name, *[s for s in path.read_text().splitlines()
                           if s.startswith(('状态：', '范围：', '下一步：'))], sep='  ')


def begin(name):
    if not re.fullmatch(r'[0-9]{8}-[a-z0-9-]{1,60}', name):
        raise SystemExit('任务名示例 20261212-wave')
    path = TASKS / (name + '.md')
    with path.open('x') as out:
        out.write(f"""# {name}
状态：进行中
基线：{git('rev-parse','HEAD')} / {git('branch','--show-current')}
范围：填写负责路径、接口和不改动项
用户要求与纠正：
决定与理由：
已完成及证据：
部分完成与风险：
验证命令与结果：
未验证与未开始：
数据快照或不涉及：
下一步：填写恢复第一条命令与预期
""")
    print(path)


def backup(sha):
    directory = Path(git('rev-parse', '--absolute-git-dir')).parent
    if directory == ROOT and ROOT.parent.name == 'release_work':
        dest = ROOT.parents[1] / '.checkpoint' / 'bundles'
    else:
        dest = Path(git('rev-parse', '--absolute-git-dir')) / 'bundles'
    dest.mkdir(mode=0o700, parents=True, exist_ok=True)
    target = dest / (sha + '.bundle')
    if not target.exists():
        with tempfile.TemporaryDirectory(dir=dest) as d:
            tmp = Path(d) / 'copy.bundle'
            git('bundle', 'create', str(tmp), 'HEAD')
            if git('bundle', 'list-heads', str(tmp), 'HEAD').split()[0] != sha:
                raise SystemExit('HEAD 已变化，请重新备份')
            os.link(tmp, target)
    git('bundle', 'verify', str(target))
    if git('bundle', 'list-heads', str(target), 'HEAD').split()[0] != sha:
        raise SystemExit('备份版本不匹配')
    print(target, '仅含 HEAD 可达历史')


def audit(base, sha):
    git('merge-base', '--is-ancestor', base, sha)
    seen = set()
    for rev in git('rev-list', base + '..' + sha).splitlines():
        paths = git('diff-tree', '-m', '--root', '-r', '--no-commit-id', '--no-renames',
                    '--diff-filter=AMT', '--name-only', '-z', rev, binary=True)
        for raw in paths.split(b'\0'):
            if not raw:
                continue
            path = os.fsdecode(raw)
            obj = git('rev-parse', rev + ':' + path)
            if (path, obj) in seen:
                continue
            seen.add((path, obj))
            issues = findings(Path(path), git('cat-file', 'blob', obj, binary=True))
            if issues:
                raise SystemExit(f'{rev[:9]} {path} {issues}')
    print('检查通过，文件版本数', len(seen))


def remote():
    return git('ls-remote', '--exit-code', 'origin', REF).split()[0]


def sync(sha, expected):
    if (git('branch', '--show-current') != BRANCH or expected != sha or
        git('remote', 'get-url', '--push', '--all', 'origin') != 'https://github.com/Ginger118/A4G.git'
        or git('remote', 'get-url', 'origin') != 'https://github.com/Ginger118/A4G.git'):
        raise SystemExit('请核对分支、目标仓库和完整提交号')
    backup(sha)
    base = remote()
    if base != sha:
        audit(base, sha)
        print(git('log', '--oneline', base + '..' + sha), flush=True)
        git('-c', 'push.followTags=false', 'push', 'origin', sha + ':' + REF)
    if remote() != sha:
        raise SystemExit('远端回读不一致')
    print('远端已确认', sha)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='action', required=True)
    for cmd in ('resume', 'backup', 'audit'):
        sub.add_parser(cmd)
    sub.add_parser('begin').add_argument('name')
    sub.add_parser('find').add_argument('keyword')
    sub.add_parser('sync').add_argument('sha')
    args = parser.parse_args()
    sha = git('rev-parse', 'HEAD')
    if args.action == 'find':
        print(git('log', '-i', '--fixed-strings', '--grep=' + args.keyword, '--oneline'))
        result = sp.run(['git', 'grep', '-n', '-i', '-F', '-e', args.keyword, '--', '*.md'], cwd=ROOT)
        if result.returncode > 1:
            raise SystemExit(result.returncode)
    elif args.action == 'begin':
        begin(args.name)
    elif args.action == 'backup':
        backup(sha)
    elif args.action == 'audit':
        audit(git('rev-parse', 'origin/' + BRANCH), sha)
    elif args.action == 'sync':
        sync(sha, args.sha)
    else:
        resume()


if __name__ == '__main__':
    try:
        main()
    except (sp.CalledProcessError, OSError) as error:
        raise SystemExit(f'未完成，请核对本地状态及远端连接。{error}')
