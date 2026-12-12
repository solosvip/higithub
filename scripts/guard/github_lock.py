#!/usr/bin/env python3
"""GitHub 锁体检：main 的保护和仓库设置，是不是还和 scripts/github/main-protection.json 约定的一致。

用法：
  python3 scripts/guard/github_lock.py                 只读核对（不改任何东西）。退出码 0 一致 / 1 不对 / 2 没能核对
  python3 scripts/guard/github_lock.py --apply --dry-run   只打印要发给 GitHub 的请求，一个都不发
  python3 scripts/guard/github_lock.py --apply         按约定写回 GitHub（先打印要改什么，再改，改完读回来再核对一遍）

!! --apply 是改 GitHub 设置的写操作：只在用户明确同意后，由 AI 或用户本人运行；运行前先用 --dry-run 给用户看预览。
   它最多发两个请求（仓库的合并设置、main 的保护；约定不锁 main 时只发前一个），正文就是约定文件里的原样，
   不做约定之外的任何事。

为什么要它：锁在 GitHub 的服务器上，仓库里的文字和钩子都管不到它。仓库被转进免费组织、有人在网页上
点掉了保护，main 的锁就悄悄没了，「main 只经 PR 改动」只剩 AI 自觉。所以每次开 Claude Code 会话
（session_start.py）都只读核对一遍，同时核对本机 git 钩子已启用。
以约定文件为准而不是「看着像锁了」：GitHub 上多出一条没登记的必过检查也算不一致，
这样改锁的人必须同时改约定文件，而改约定文件要经 PR。
免费账号下的私有仓库 GitHub 不让上锁，或用户定了不给 main 上锁：用户同意只靠本机钩子把关后，约定文件写 lockMain: false 和 lockMainNote，
体检就只核对仓库设置和本机钩子，不再每次报「锁不对」。用户定了先不建 GitHub 仓库时写 localOnlyNote，
没有远端期间体检只核对本机钩子，不再每次报「约定没填好」。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Callable, List, Optional, Set, Tuple

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # 用 python3 -I 启动时也找得到同目录的模块

from guard_git import toplevel, try_git  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
CONFIG_PATH = ROOT / 'scripts' / 'github' / 'main-protection.json'
DEFAULT_WORKFLOW = '.github/workflows/check.yml'
HOOKS_DIR = '.githooks'
GH_TIMEOUT = 10

PROTECTION_NAMES = {
    'enforce_admins': '管理员也受同样限制（用户的账号和 AI 用的是同一个，必须受限）',
    'required_pull_request_reviews': '必须经 PR 才能改',
    'required_pull_request_reviews.required_approving_review_count': '合并所需批准数',
    'required_pull_request_reviews.dismiss_stale_reviews': '新提交后作废旧批准',
    'required_pull_request_reviews.require_code_owner_reviews': '要求代码负责人批准',
    'required_status_checks': '必过的检查（required_status_checks）',
    'required_status_checks.strict': '合并前必须先同步最新 main',
    'required_status_checks.checks': '必过检查的清单',
    'required_status_checks.checks.0.context': '必过检查的名字',
    'required_status_checks.checks.0.app_id': '必过检查的来源（应为 GitHub Actions）',
    'restrictions': '限定谁能推送',
    'required_linear_history': '要求线性历史',
    'allow_force_pushes': '允许强推',
    'allow_deletions': '允许删除分支',
    'block_creations': '禁止创建同名分支',
    'required_conversation_resolution': '要求解决所有评论才能合并',
    'lock_branch': '把分支设为只读',
    'allow_fork_syncing': '允许 fork 同步',
}
SETTING_NAMES = {
    'private': '仓库是否私有',
    'allow_merge_commit': '允许普通合并',
    'allow_squash_merge': '允许压缩合并（squash）',
    'allow_rebase_merge': '允许变基合并（rebase）',
    'delete_branch_on_merge': '合并后自动删分支',
}


LOCKED_TEXT = '一致（main 只能经 PR 改动、必须通过检查、管理员同样受限、禁止强推和删除；{merges}；本机 git 钩子已启用）。'
NO_LOCK_TEXT = ('一致（按约定 main 不上锁：{note}；{merges}；本机 git 钩子已启用）。'
                'main 只靠本机钩子把关，照样不在 main 上提交、不推 main，走分支和 PR。')
LOCAL_ONLY_TEXT = ('按约定还没建 GitHub 仓库（{note}），没有锁可核对；本机 git 钩子已启用，main 只靠本机钩子把关。'
                   '建了仓库后清空约定文件里的 localOnlyNote，照 AGENTS.md H 段写的补齐。')


class LockUnknown(Exception):
    """没能核对（gh 没装、没登录、没网络、约定没填好、还没有远端仓库……），和「核对了、锁不对」是两回事"""


def load_config(path: Path = CONFIG_PATH) -> dict:
    return json.loads(Path(path).read_text(encoding='utf-8'))


def workflow_file(config: dict) -> str:
    """必过检查所在的检查流程文件（相对项目根）。约定文件写了 workflow 用它，没写是套件自带的 check.yml"""
    return config.get('workflow') or DEFAULT_WORKFLOW


def lock_main(config: dict) -> bool:
    """约定要不要给 main 上锁。没写默认要锁；免费账号的私有仓库，或用户定了不上锁，经用户同意才约定成不锁"""
    return config.get('lockMain', True) is not False


def unfilled_items(config: dict) -> List[str]:
    """约定文件里初始化时要按实际填、却还是占位的地方"""
    items = []
    repo = config.get('repo', '')
    if not isinstance(repo, str) or repo == 'OWNER/REPO' or not re.fullmatch(r'[^/\s]+/[^/\s]+', repo):
        items.append(f'repo 还是占位「{repo}」，要填成 GitHub 上的「账号/仓库名」')
    if not isinstance(config.get('repoSettings', {}).get('private'), bool):
        items.append('repoSettings.private 还没按实际填（私有填 true，公开填 false，不带引号）')
    if not isinstance(config.get('lockMain', True), bool):
        items.append('lockMain 要填 true 或 false（不带引号）')
    elif not lock_main(config) and not str(config.get('lockMainNote') or '').strip():
        items.append('lockMain 是 false（不锁 main），lockMainNote 却没写哪天、谁同意的、为什么')
    return items


def contract_notes(config: dict) -> List[str]:
    """检查入口的提醒：约定文件里还是占位的地方。用户定了先不建 GitHub 仓库时，占位是约定好的，不提醒"""
    if str(config.get('localOnlyNote') or '').strip():
        return []
    return [f'scripts/github/main-protection.json 还没填好：{item}' for item in unfilled_items(config)]


# ───────────── 核对（纯函数） ─────────────

def compare_lock(config: dict, repo: Optional[dict], protection: Optional[dict], hooks_path: Optional[str],
                 protection_note: Optional[str] = None) -> List[str]:
    """把 GitHub 的现状和约定对一遍，返回不一致的地方（每条一句人话）；空列表表示一致。

    repo：GitHub 返回的仓库信息，找不到仓库为 None；protection：main 的保护，未保护为 None；
    hooks_path：本机 core.hooksPath；protection_note：保护读不到时的特别说明（比如免费账号的私有仓库不能上锁）
    """
    problems = []
    if repo is None:
        problems.append(f'找不到仓库 {config["repo"]}（被转移、改名、删除了，或这个 gh 账号没有访问权限），main 的保护无从核对')
    else:
        if repo.get('full_name') != config['repo']:
            problems.append(f'仓库现在叫 {repo.get("full_name")}，约定是 {config["repo"]}'
                            '（被转移或改名了？私有仓库转到免费组织后，分支保护会直接消失）')
        for key, want in config['repoSettings'].items():
            if repo.get(key) != want:
                problems.append(f'{SETTING_NAMES.get(key, key)}：现在是{_show(repo.get(key))}，约定是{_show(want)}')
        if not lock_main(config):
            pass                                                    # 约定不锁 main：只核对仓库设置和本机钩子
        elif protection is None:
            problems.append(protection_note or f'{config["branch"]} 没有受保护（GitHub 上显示「未保护」）：谁都能直接改、强推、删除')
        else:
            problems.extend(_diff(config['protection'], protection, ''))
    return problems + hooks_problems(hooks_path)


def hooks_problems(hooks_path: Optional[str]) -> List[str]:
    if hooks_path == HOOKS_DIR:
        return []
    now = f'「{hooks_path}」' if hooks_path else '没设置'
    return [f'本机没有启用仓库里的 git 钩子（core.hooksPath 现在是{now}，应为 {HOOKS_DIR}）：'
            f'开一次 Claude Code 会话会自动启用，或运行 git config core.hooksPath {HOOKS_DIR}']


def _diff(expected, actual, path: str) -> List[str]:
    """逐项对：约定里写了的才比，GitHub 多返回的字段不管。「是否」类的项 GitHub 返回 {enabled: 布尔}，按里面的布尔比"""
    name = PROTECTION_NAMES.get(path, path)
    if isinstance(expected, (dict, list)):
        if actual is None:
            return [f'{name}：现在是{_show(actual)}，约定是已设置']
        if isinstance(expected, list):
            # 列表（如必过检查）条数也要一致：GitHub 上多出一条没登记的也算不一致
            if not isinstance(actual, list) or len(actual) != len(expected):
                return [f'{name}：现在是{_show(actual)}，约定是{_show(expected)}']
            pairs = [(str(i), want, actual[i]) for i, want in enumerate(expected)]
        else:
            if not isinstance(actual, dict):
                return [f'{name}：现在是{_show(actual)}，约定是{_show(expected)}']
            pairs = [(key, want, actual.get(key)) for key, want in expected.items()]
        found = []
        for key, want, got in pairs:
            found.extend(_diff(want, got, f'{path}.{key}' if path else key))
        return found
    now = actual.get('enabled') if isinstance(actual, dict) and 'enabled' in actual else actual
    same = now is None if expected is None else (now == expected and type(now) is type(expected))
    return [] if same else [f'{name}：现在是{_show(now)}，约定是{_show(expected)}']


def _show(value) -> str:
    if value is True:
        return '是'
    if value is False:
        return '否'
    if value is None:
        return '没有'
    return json.dumps(value, ensure_ascii=False) if isinstance(value, (dict, list)) else str(value)


# ───────────── 锁约定和检查流程自洽（check.py 用，纯函数） ─────────────

def workflow_check_names(text: str) -> Set[str]:
    """check.yml 里每个检查任务在 GitHub 上显示的名字：任务写了 name 就是 name，没写就是任务的键名。
    不引第三方 YAML 库，只认 jobs: 下面一层的键和它们自己的 name。"""
    names: Set[str] = set()
    in_jobs = False
    job_indent = key_indent = None
    current = None
    for raw in text.splitlines():
        line = re.sub(r'(^|\s)#.*$', '', raw).rstrip()
        if not line.strip():
            continue
        indent = len(line) - len(line.lstrip(' '))
        if indent == 0:
            in_jobs = line.strip() == 'jobs:'
            job_indent = key_indent = current = None
            continue
        if not in_jobs:
            continue
        job_indent = indent if job_indent is None else job_indent
        if indent == job_indent:
            match = re.fullmatch(r'\s*([A-Za-z0-9_-]+)\s*:', line)
            current = match.group(1) if match else None
            key_indent = None
            if current:
                names.add(current)
        elif current and indent > job_indent:
            key_indent = indent if key_indent is None else key_indent
            match = re.fullmatch(r'\s*name\s*:\s*(.+)', line)
            if indent == key_indent and match:
                names.discard(current)
                names.add(match.group(1).strip().strip('\'"'))
    return names


def contract_problems(config: dict, workflow_text: Optional[str]) -> List[str]:
    checks = config.get('protection', {}).get('required_status_checks', {}).get('checks', [])
    required = [check.get('context') for check in checks]
    if workflow_text is None:
        return [f'{workflow_file(config)} 不存在：main-protection.json 要求的必过检查永远不会出现，PR 合不进去']
    names = workflow_check_names(workflow_text)
    return [f'main-protection.json 要求必须通过的检查「{name}」，在 {workflow_file(config)} 里找不到同名的检查任务'
            f'（现有：{"、".join(sorted(names)) or "没有"}）。GitHub 会一直等一个不会出现的检查，PR 永远合不进去；两边改成同一个名字'
            for name in required if name not in names]


# ───────────── 取现状（只读）和写回 ─────────────

RunGh = Callable[[List[str], Optional[str]], Tuple[int, str, str]]


def default_run_gh(args: List[str], stdin_text: Optional[str] = None) -> Tuple[int, str, str]:
    try:
        result = subprocess.run(['gh', *args], input=(stdin_text or '').encode('utf-8'), stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, timeout=GH_TIMEOUT, env=dict(os.environ, GH_PROMPT_DISABLED='1'))
    except FileNotFoundError:
        raise LockUnknown('这台机器上没装 gh（GitHub 命令行工具）') from None
    except subprocess.TimeoutExpired:
        raise LockUnknown(f'gh 超过 {GH_TIMEOUT} 秒没有回应（可能没网络）') from None
    except OSError as error:
        raise LockUnknown(f'没法运行 gh：{error}') from None
    return result.returncode, result.stdout.decode('utf-8', 'replace'), result.stderr.decode('utf-8', 'replace')


def fetch_live_state(config: dict, run_gh: RunGh = default_run_gh) -> dict:
    """只读地取 GitHub 上的现状：只发不带任何选项的 gh api（即 GET）。取不到时抛 LockUnknown"""
    repo = _get_json(run_gh, f'repos/{config["repo"]}')
    if not repo['ok']:
        if repo['http'] == 404:
            return {'repo': None, 'protection': None, 'note': None}
        raise LockUnknown(_reason(repo))
    if not lock_main(config):
        return {'repo': repo['body'], 'protection': None, 'note': None}
    protection = _get_json(run_gh, f'repos/{config["repo"]}/branches/{config["branch"]}/protection')
    if protection['ok']:
        return {'repo': repo['body'], 'protection': protection['body'], 'note': None}
    text = protection['message']
    if protection['http'] == 404 and re.search(r'not protected', text, re.I):
        return {'repo': repo['body'], 'protection': None, 'note': None}
    if protection['http'] == 404 and re.search(r'branch not found', text, re.I):
        raise LockUnknown(f'远端还没有 {config["branch"]} 分支（第一次推送之后才能上锁、才能核对）')
    if protection['http'] == 403 and re.search(r'upgrade to github pro|make this repository public', text, re.I):
        note = (f'{config["branch"]} 没有上锁，也上不了锁：这是免费账号下的私有仓库，GitHub 不允许给它设分支保护'
                '（要么升级 GitHub Pro / Team，要么把仓库改成公开，要么和用户商定不锁 main：'
                '商定了就在约定文件里把 lockMain 改成 false，lockMainNote 写清哪天、谁同意的）')
        return {'repo': repo['body'], 'protection': None, 'note': note}
    raise LockUnknown(_reason(protection))


def _get_json(run_gh: RunGh, path: str) -> dict:
    code, stdout, stderr = run_gh(['api', path], None)
    if code == 0:
        try:
            return {'ok': True, 'body': json.loads(stdout)}
        except ValueError:
            return {'ok': False, 'http': None, 'message': 'gh 返回的不是 JSON'}
    text = f'{stderr}\n{stdout}'
    match = re.search(r'\(HTTP (\d{3})\)', text) or re.search(r'"status"\s*:\s*"(\d{3})"', text)
    first = next((line.strip() for line in stderr.splitlines() if line.strip()), '')
    return {'ok': False, 'http': int(match.group(1)) if match else None, 'message': f'{first} {stdout.strip()}'.strip()}


def _reason(result: dict) -> str:
    message = result['message']
    if result['http'] in (401, 403) or re.search(r'auth login|authentication', message, re.I):
        return f'gh 没登录 GitHub 或没有权限（运行 gh auth status 看看）：{message}'
    return f'gh 返回：{message or "没有任何输出（可能超时或没网络）"}'


def apply_requests(config: dict) -> List[Tuple[str, str, dict]]:
    """写回要发的请求：先仓库的合并设置，再 main 的保护（约定不锁 main 时不发）。正文就是约定文件里的原样"""
    requests = [('PATCH', f'repos/{config["repo"]}', config['repoSettings'])]
    if lock_main(config):
        requests.append(('PUT', f'repos/{config["repo"]}/branches/{config["branch"]}/protection', config['protection']))
    return requests


def merge_rule(config: dict) -> str:
    """约定允许哪几种合并，说成一句话：只开普通合并是「只允许普通合并」，开了几种就一一列出"""
    settings = config.get('repoSettings') or {}
    kinds = [name for key, name in (('allow_merge_commit', '普通合并'), ('allow_squash_merge', '压缩合并'),
                                    ('allow_rebase_merge', '变基合并')) if settings.get(key)]
    if not kinds:
        return '一种合并方式都没开'
    return ('只允许' if len(kinds) == 1 else '允许') + '、'.join(kinds)


def plain_summary(config: dict) -> List[str]:
    """写回以后是什么样，用大白话一条一句，--apply 前讲给用户听。从约定文件算出来，不另写一份"""
    settings = config['repoSettings']
    lines = [f'合并 PR {merge_rule(config)}'
             + ('，合并后自动删掉远端分支' if settings.get('delete_branch_on_merge') else '')]
    if not lock_main(config):
        return lines + [f'main 不上锁（{str(config.get("lockMainNote") or "").strip()}），只靠本机 git 钩子把关']
    protection = config['protection']
    reviews = protection.get('required_pull_request_reviews')
    if reviews is not None:
        count = reviews.get('required_approving_review_count') or 0
        lines.append('main 只能经 PR 改，谁都不能直接提交或推送' + (f'，要 {count} 个人批准' if count else '，不需要别人批准'))
    if protection.get('enforce_admins'):
        lines.append('管理员也一样受限（用户自己的账号和 AI 用的是同一个）')
    checks = protection.get('required_status_checks')
    if checks:
        names = '、'.join(str(item.get('context')) for item in checks.get('checks') or [])
        lines.append(f'检查 {names} 没通过的 PR 合不进去')
        if checks.get('strict'):
            lines.append('分支要先同步最新的 main 才能合并')
    banned = [name for key, name in (('allow_force_pushes', '强推'), ('allow_deletions', '删除')) if not protection.get(key)]
    if banned:
        lines.append('main 不能' + '、不能'.join(banned))
    return lines


# ───────────── 流程：核对 / 写回 ─────────────

def check(root: Path = ROOT, run_gh: RunGh = default_run_gh, config_path: Optional[Path] = None) -> Tuple[int, List[str]]:
    """返回 (退出码, 内容)：0 一致 [说明]（说明里带约定允许的合并方式）；1 不对 [问题…]；2 没能核对 [原因]"""
    try:
        config = load_config(config_path or root / 'scripts' / 'github' / 'main-protection.json')
        local_note = str(config.get('localOnlyNote') or '').strip()
        if local_note and toplevel(root) is not None and not try_git(root, ['remote']):
            problems = hooks_problems(try_git(root, ['config', '--get', 'core.hooksPath']))
            return (1, problems) if problems else (0, [LOCAL_ONLY_TEXT.format(note=local_note)])
        unfilled = unfilled_items(config)
        if unfilled:
            raise LockUnknown('约定文件 scripts/github/main-protection.json 还没填好：' + '；'.join(unfilled))
        if toplevel(root) is None:
            raise LockUnknown('这里还不是 git 仓库')
        if not try_git(root, ['remote']):
            raise LockUnknown('本地仓库还没有远端（还没建 GitHub 仓库，或还没 git remote add origin）')
        live = fetch_live_state(config, run_gh)
    except LockUnknown as error:
        return 2, [str(error)]
    except (OSError, ValueError, KeyError) as error:
        return 2, [f'约定文件读不了：{error}']
    hooks_path = try_git(root, ['config', '--get', 'core.hooksPath'])
    problems = compare_lock(config, live['repo'], live['protection'], hooks_path, live['note'])
    if problems:
        return 1, problems
    if lock_main(config):
        return 0, [LOCKED_TEXT.format(merges=merge_rule(config))]
    return 0, [NO_LOCK_TEXT.format(note=str(config['lockMainNote']).strip(), merges=merge_rule(config))]


def report(code: int, detail: List[str]) -> str:
    if code == 0 and detail:
        return 'GitHub 锁体检：' + detail[0]
    if code == 0:
        return 'GitHub 锁体检：' + LOCKED_TEXT.format(merges='只允许普通合并')
    if code == 2:
        reason = detail[0] if detail else '原因不明'
        return f'GitHub 锁体检：没能核对（{reason}）。不影响开工；条件具备后可运行 python3 scripts/guard/github_lock.py 再核对。'
    return '\n'.join([
        '⚠ GitHub 锁体检：发现问题——',
        *[f'  · {problem}' for problem in detail],
        '这些会让「main 只经 PR 改动」失效。第一件事：先告诉用户（用大白话说清哪里不对、会有什么后果），在恢复之前不要合并 PR、不要推 main（推分支、开 PR 不受影响）。',
        '恢复方法：经用户同意后运行 python3 scripts/guard/github_lock.py --apply（先加 --dry-run 看预览），'
        '它只会按 scripts/github/main-protection.json 恢复约定的样子。',
    ])


def apply(dry_run: bool, root: Path = ROOT, run_gh: RunGh = default_run_gh) -> int:
    config = load_config(root / 'scripts' / 'github' / 'main-protection.json')
    unfilled = unfilled_items(config)
    if unfilled:
        print('约定文件还没填好，不能写回：' + '；'.join(unfilled))
        return 2
    requests = apply_requests(config)
    print('写回以后会是这样（先把这几条原样讲给用户，用户同意了再去掉 --dry-run 执行）：')
    for number, line in enumerate(plain_summary(config), 1):
        print(f'  {number}. {line}')
    print('\n将要发给 GitHub 的请求：')
    for method, path, body in requests:
        print(f'{method} {path}\n{json.dumps(body, ensure_ascii=False, indent=2)}\n')
    if dry_run:
        print('（--dry-run：以上只是预览，没有发出任何请求）')
        return 0
    for method, path, body in requests:
        try:
            code, _, stderr = run_gh(['api', '-X', method, path, '--input', '-'], json.dumps(body))
        except LockUnknown as error:
            print(f'{method} {path} 没发出去：{error}')
            return 1
        if code != 0:
            print(f'{method} {path} 失败：{stderr.strip()}')
            return 1
        print(f'已发出：{method} {path}')
    # 发完再读回来核对一遍，不靠「请求成功了」
    code, detail = check(root, run_gh)
    print(report(code, detail) if code else '已写回，读回核对一致。')
    return code


def main(argv: Optional[List[str]] = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, 'reconfigure'):
            stream.reconfigure(encoding='utf-8', errors='replace')
    parser = argparse.ArgumentParser(description='核对（或经用户同意后写回）GitHub 上 main 的锁')
    parser.add_argument('--apply', action='store_true', help='按约定写回 GitHub（改设置，只在用户同意后运行）')
    parser.add_argument('--dry-run', action='store_true', help='和 --apply 一起用：只打印要发的请求，不发')
    args = parser.parse_args(argv)
    if args.dry_run and not args.apply:
        parser.error('--dry-run 要和 --apply 一起用')
    if args.apply:
        return apply(args.dry_run)
    code, detail = check()
    print(report(code, detail), file=sys.stdout if code == 0 else sys.stderr)
    return code


if __name__ == '__main__':
    sys.exit(main())
