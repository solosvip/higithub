"""主线守卫的判定规则：一条 shell 命令会不会让 main 被直接改动，或改动 GitHub 上的设置。

纯函数，不碰磁盘和网络：当前在哪个分支、某个目录是不是本仓库、远端有没有 main，都由调用方
通过 env 传进来，所以不用起 git 就能把各种写法测全。用的地方有两个：
  - AI 会话钩子 hook_main_guard.py：看得到整条命令，拦命令
  - git 自己的钩子入口 git_hook.py：只看当前分支和推送目标，共用这里的分支名和说明文字
为什么在命令这一层再拦一道：GitHub 上的锁是最后一道，AI 撞上它只会收到一句生硬的拒绝；
这里提前拦下，并且告诉它该怎么做（开分支、走 PR）。
只防「手滑和没读规则」，不防存心绕过——换个写法总是有的；真正兜底的是 GitHub 上的锁。
"""
from __future__ import annotations

import re
from typing import Dict, List, NamedTuple, Optional

from shell_words import Call, list_calls

PROTECTED = 'main'

# 在当前所在分支上新建提交的 git 子命令（merge --ff-only 和 --abort / --quit 不新建）
_NEW_COMMIT_SUBCOMMANDS = {'commit', 'merge', 'cherry-pick', 'revert', 'am', 'rebase'}
_FINISH_OPTIONS = {'--abort', '--quit'}
# git push 的选项里，值单独占一个词的
_PUSH_WITH_VALUE = {'--repo', '-o', '--push-option', '--receive-pack', '--exec'}
# gh api：-X / --method 指定请求方法；-f -F --field --raw-field --input 带请求正文（不写方法时会变成 POST）
_METHOD_OPTIONS = {'-X', '--method'}
_BODY_OPTIONS = {'-f', '-F', '--field', '--raw-field', '--input'}
_OTHER_API_WITH_VALUE = {'-H', '--header', '-q', '--jq', '-t', '--template', '--hostname', '--cache', '-p', '--preview'}
_REPO_WRITE_SUBCOMMANDS = {'edit', 'delete', 'archive', 'unarchive', 'rename'}
_RULESET_READ_SUBCOMMANDS = {'', 'list', 'ls', 'view', 'check'}

_MESSAGES = {
    'main-commit': [
        '【主线守卫】当前在 main 分支上，不能直接提交：main 上不新建提交，改动都在分支上做（见 AGENTS.md H 段「当前阶段工作方式」）。',
        '先开一条分支再提交，已经改好、还没提交的内容会一起带过去：',
        '  git switch -c <类型>/<简述>',
        '改完怎么并进 main（推分支、开 PR，或者还没建 GitHub 仓库时在本机快进合并），按 AGENTS.md H 段「当前阶段工作方式」办。',
    ],
    'main-push': [
        '【主线守卫】不能向 main 推送：main 只经 PR 改动（GitHub 上 main 上了锁的话，推了也会被拒绝；这里先拦下）。',
        '把你的分支推上去，再开 PR：',
        '  git push -u origin <分支名>',
        '  gh pr create',
        '合并按 AGENTS.md H 段「当前阶段工作方式」办。',
    ],
    'unknown-dir': [
        '【主线守卫】这条命令里 git 在哪个目录执行，钩子认不出来（路径里有变量或命令替换），不能确定它会不会改 main。',
        '请改成先 cd 到明确的路径，或用 git -C <明确的路径>，再执行。',
    ],
}


class Verdict(NamedTuple):
    kind: str      # main-commit / main-push / unknown-dir / github-write
    event: str     # 写进触发日志的事件名
    detail: str    # 写进触发日志的触发对象
    message: str   # 给 AI 看的说明


def message_of(kind: str) -> str:
    """git 钩子入口也用这份说明文字：AI 会话里和 git 里看到的一样"""
    return '\n'.join(_MESSAGES[kind])


def judge_command(command: str, env) -> Optional[Verdict]:
    """判定一条命令。返回 None 表示放行。

    env 要提供：
      cwd                              命令开始执行时所在目录
      branch_of(dir)                   该目录当前所在分支（游离状态为 None）
      branch_exists(dir, name)         该目录的仓库里有没有这个本地分支
      is_this_repo(dir)                该目录是不是本仓库（含它的 worktree）
      has_commits(dir)                 该仓库有没有任何提交（第一次提交放行用）
      remote_lacks_main(dir, remote)   确认远端还没有 main 时返回 True（第一次推送放行用）；
                                       remote 为 None 表示用默认远端；查不到一律返回 False
    """
    branches: Dict[str, Optional[str]] = {}   # 目录 → 命令执行到这一步时所在的分支，跟着 switch / checkout 变
    committed: Dict[str, bool] = {}           # 目录 → 执行到这一步时仓库里有没有提交（第一次提交之后就有了）
    for call in list_calls(command, env.cwd):
        if call.program == 'gh':
            verdict = _judge_gh(call)
            if verdict:
                return verdict
            continue
        if call.dir is not None and not env.is_this_repo(call.dir):
            continue  # 别的仓库不归这里管
        key = call.dir or ''
        # 路径里有变量、认不出目录时按「在 main 上」处理：宁可多拦一次，让 AI 写明路径
        if key in branches:
            branch = branches[key]
        else:
            branch = PROTECTED if call.dir is None else env.branch_of(call.dir)
        verdict = _judge_git(call, branch, env, committed)
        if verdict:
            return verdict
        if call.subcommand in _NEW_COMMIT_SUBCOMMANDS and call.dir is not None:
            committed[key] = True
        branches[key] = _branch_after(call, branch, env)
    return None


def _judge_git(call: Call, branch: Optional[str], env, committed: Dict[str, bool]) -> Optional[Verdict]:
    if call.subcommand == 'push':
        return _judge_push(call, branch, env)
    if call.subcommand not in _NEW_COMMIT_SUBCOMMANDS or branch != PROTECTED:
        return None
    if any(arg in _FINISH_OPTIONS for arg in call.args):
        return None
    if call.subcommand == 'merge' and '--ff-only' in call.args:
        return None
    if call.dir is None:
        return _unknown_dir(call)
    # 例外：仓库还没有任何提交时，第一次提交只能落在 main 上（还没有别的分支可开），放行
    if call.subcommand == 'commit':
        key = call.dir
        if key not in committed:
            committed[key] = env.has_commits(call.dir)
        if not committed[key]:
            return None
    return _verdict('main-commit', '在main上提交', f'git {call.subcommand}')


def _judge_push(call: Call, branch: Optional[str], env) -> Optional[Verdict]:
    flags = set()
    positionals: List[str] = []
    remote_option = None
    i = 0
    while i < len(call.args):
        arg = call.args[i]
        if arg == '--':
            positionals.extend(call.args[i + 1:])
            break
        if arg.startswith('-'):
            name = arg.split('=', 1)[0]
            flags.add(name)
            if arg in _PUSH_WITH_VALUE:
                if arg == '--repo' and i + 1 < len(call.args):
                    remote_option = call.args[i + 1]
                i += 1
            elif name == '--repo' and '=' in arg:
                remote_option = arg.split('=', 1)[1]
        else:
            positionals.append(arg)
        i += 1
    remote = positionals[0] if positionals else remote_option

    verdict = None
    if '--all' in flags or '--mirror' in flags:
        which = '--all' if '--all' in flags else '--mirror'
        verdict = _verdict('main-push', '推送main', f'git push {which}（会连 main 一起推）')
    else:
        refspecs = positionals[1:]  # 第一个是远端
        if not refspecs:
            # 不带目标的推送推的是当前分支；只推标签的不算
            if '--tags' in flags or branch != PROTECTED:
                return None
            if call.dir is None:
                return _unknown_dir(call)
            verdict = _verdict('main-push', '推送main', '不带目标的 git push，当前就在 main')
        for spec in refspecs:
            target = _destination_of(spec, branch) or ''
            if target == PROTECTED or '*' in target:
                verdict = _verdict('main-push', '推送main', f'git push … {spec}')
                break
    if verdict is None:
        return None
    # 例外：远端还没有 main（新仓库第一次推送），放行。认不出目录时查不了，照拦
    if call.dir is not None and env.remote_lacks_main(call.dir, remote):
        return None
    return verdict


def _destination_of(spec: str, branch: Optional[str]) -> Optional[str]:
    """推送时「冒号右边」才是远端的分支名：feat/x:main 推的是 main；没有冒号时两边同名；HEAD 指当前分支"""
    body = spec[1:] if spec.startswith('+') else spec
    target = body.split(':', 1)[1] if ':' in body else body
    if target.startswith('refs/heads/'):
        target = target[len('refs/heads/'):]
    return branch if target == 'HEAD' else target


def _branch_after(call: Call, branch: Optional[str], env) -> Optional[str]:
    """git switch / checkout 会换分支。checkout <名字> 既可能是切分支也可能是还原文件，只在名字确实是本地分支时才算切换"""
    args = call.args
    if call.subcommand == 'switch':
        if '--detach' in args or '-d' in args or '-' in args:
            return None
        for i, arg in enumerate(args):
            if arg in ('-c', '-C', '--create', '--force-create'):
                return args[i + 1] if i + 1 < len(args) else branch
        return next((arg for arg in args if not arg.startswith('-')), branch)
    if call.subcommand == 'checkout':
        for i, arg in enumerate(args):
            if arg in ('-b', '-B'):
                return args[i + 1] if i + 1 < len(args) else branch
        if len(args) == 1 and not args[0].startswith('-') and call.dir is not None and env.branch_exists(call.dir, args[0]):
            return args[0]
    return branch


def _judge_gh(call: Call) -> Optional[Verdict]:
    first = call.args[0] if call.args else ''
    second = call.args[1] if len(call.args) > 1 else ''
    if call.subcommand == 'repo' and first in _REPO_WRITE_SUBCOMMANDS:
        return _github_write(f'gh repo {first}')
    if call.subcommand == 'repo' and first == 'deploy-key' and second in ('add', 'delete'):
        return _github_write(f'gh repo deploy-key {second}')
    if call.subcommand == 'api' and _api_writes(call.args):
        return _github_write('gh api 的写请求')
    if call.subcommand == 'ruleset' and first not in _RULESET_READ_SUBCOMMANDS:
        return _github_write(f'gh ruleset {first}')
    if call.subcommand in ('secret', 'variable') and first in ('set', 'delete', 'remove'):
        return _github_write(f'gh {call.subcommand} {first}')
    return None


def _api_writes(args: List[str]) -> bool:
    """gh api 默认是只读的 GET；写了 -X 非 GET，或带了请求正文又没明说 GET，就是写。graphql 看有没有 mutation。

    不按请求地址细分「是不是设置」：地址的写法太多（/repos、{owner}/{repo}、graphql），按地址认容易漏，
    所以一律当写请求拦下，交给用户。发评论、建标签请改用 gh issue / gh pr / gh label 子命令。
    """
    method = None
    has_body = False
    positionals = []
    i = 0
    while i < len(args):
        arg = args[i]
        eq = arg.find('=') if arg.startswith('--') else -1
        name = arg if eq == -1 else arg[:eq]

        def take_value():
            nonlocal i
            if eq != -1:
                return arg[eq + 1:]
            i += 1
            return args[i] if i < len(args) else ''

        if name in _METHOD_OPTIONS:
            method = take_value().upper()
        elif arg.startswith('-X') and len(arg) > 2:
            method = arg[2:].upper()
        elif name in _BODY_OPTIONS:
            has_body = True
            take_value()
        elif len(arg) > 2 and arg[:2] in ('-f', '-F'):
            has_body = True
        elif name in _OTHER_API_WITH_VALUE:
            take_value()
        elif not arg.startswith('-'):
            positionals.append(arg)
        i += 1
    if positionals and positionals[0] == 'graphql':
        return re.search(r'\bmutation\b', ' '.join(args), re.IGNORECASE) is not None
    return method != 'GET' if method is not None else has_body


def _verdict(kind: str, event: str, detail: str) -> Verdict:
    return Verdict(kind, event, detail, message_of(kind))


def _unknown_dir(call: Call) -> Verdict:
    return _verdict('unknown-dir', '认不出目录', f'git {call.subcommand}')


def _github_write(detail: str) -> Verdict:
    message = '\n'.join([
        f'【主线守卫】这条命令会改 GitHub 上的设置或数据（{detail}）。',
        '改 GitHub 上的设置要由用户本人确认并亲自执行，AI 不自行执行。',
        '请用大白话告诉用户要改什么、为什么，再把完整命令给用户，让用户自己执行'
        '（Claude Code 里用户可以在对话框输入 ! 加这条命令，输出会带回本会话）。',
        '唯一的例外：main 的锁丢了或被改弱时，用户同意后可以运行 python3 scripts/guard/github_lock.py --apply'
        '（先加 --dry-run 看预览），它只会按 scripts/github/main-protection.json 恢复约定的样子。',
        '不要换个写法绕过这道拦截；只读的 gh api（不带 -X、-f 这类参数）不受影响。',
    ])
    return Verdict('github-write', '改GitHub设置', detail, message)
