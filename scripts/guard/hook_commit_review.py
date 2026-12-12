#!/usr/bin/env python3
"""提交前拷问（会话钩子；登记在 docs/agents/钩子登记册.md）。

挂在 AI 执行命令之前：Claude Code 的 .claude/settings.json、Codex 的 .codex/hooks.json，
两边都是 PreToolUse 钩子、匹配 Bash，从标准输入拿到这次要执行的命令。
AI 要在本仓库 git 提交时，同一份暂存内容第一次拦下（退出码 2，说明写到 stderr，AI 看得到），
列出改动文件的行数和拷问；AI 把回答写进给用户的提交报告，再原样执行同一条提交，第二次放行。
另外三种情况也拦下：暂存和提交写在同一条命令里、或者提交绕过暂存区（-a -o -i -p、commit 后面写路径），
要求分开执行；认不出要提交哪个仓库（路径里有变量），要求写明路径；钩子自身出错。

为什么要它：行数检查只守得住底线，一个 300 行的文件管了三件事它看不出来；
而「改完自己检查一下」这种靠 AI 自觉的环节，实测都会衰减到 0——所以由钩子在提交那一刻触发。
范围：同一仓库另开的 worktree 也算本仓库（按 git 公共目录认）；别的仓库不管。
"""
from __future__ import annotations

import hashlib
import os
import re
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # 用 python3 -I 启动时也找得到同目录的模块

import guard_config  # noqa: E402
from file_lines import collect_changes, describe_change, find_violations  # noqa: E402
from guard_git import common_dir, parse_name_status, run_git, toplevel, try_git  # noqa: E402
from hook_runtime import ROOT, block_with, command_of, cwd_of, read_hook_input, utf8_stdio  # noqa: E402
from line_width import describe_wide_line, find_wide_lines  # noqa: E402
from shell_words import analyze_commit  # noqa: E402

HOOK_NAME = '提交前拷问'
MARKER_DIR_NAME = 'guard-commit-review'
UNKNOWN = '认不出'
DAY = 24 * 60 * 60


def questions(config) -> list:
    return [
        '逐个列出改动的文件，每个用一句话说它管什么事。有没有一个文件在干几件不搭界的事？一句话说不清、要用「和」连起两件事的，就该拆。',
        f'哪些文件超过 {config.shrink_only_from} 行，或者比原来更长了？为什么不拆？',
        '这次新写的逻辑，项目里原来有没有类似的实现？你搜了哪些关键词？',
        '有没有直接引用别的模块内部的文件，或者让底层模块反过来依赖上层？',
        '新功能和修的 bug，各对应哪一条测试？没有测试的，说明为什么。',
        '有没有把密钥、密码、个人信息、正式环境的地址、本机的完整路径写进代码或数据？',
    ]


def main() -> None:
    utf8_stdio()
    payload = read_hook_input()
    command = command_of(payload)
    if not re.search(r'\bgit\b', command) or not re.search(r'\bcommit\b', command):
        sys.exit(0)
    try:
        review(command, cwd_of(payload))
    except Exception as error:  # noqa: BLE001
        # 认出可能是提交命令以后出的错，宁可拦下也不悄悄放过：拦下时用户和 AI 都看得见
        block(('钩子出错', str(error).split('\n')[0]), f'提交前拷问钩子自身出错：{error}\n请把这条报错告诉用户，修好钩子再提交。')
    sys.exit(0)


def review(command: str, cwd: str) -> None:
    this_repo = common_dir(ROOT)
    analysis = analyze_commit(command, cwd)
    targets = [_repo_of(path) for path in analysis.commit_dirs]
    if UNKNOWN in targets:
        block(('看不懂命令', '提交目录里有变量'),
              '这条命令里的 git 提交在哪个目录执行，钩子认不出来（路径里有变量或命令替换）。\n'
              '请改成先 cd 到明确的路径，或用 git -C <明确的路径>，再提交。')

    def is_ours(target):
        return target not in (None, UNKNOWN) and this_repo is not None and common_dir(target) == this_repo

    # 要提交的那个工作目录：主目录或另开的 worktree；后面看暂存、留记号都在它里面
    workdir = next((target for target in targets if is_ours(target)), None)
    if workdir is None:
        return
    stages_here = any(_repo_of(path) == UNKNOWN or is_ours(_repo_of(path)) for path in analysis.staging_dirs)
    if stages_here or analysis.bypasses_staging:
        block(('要求分开暂存', '暂存与提交写在同一条命令' if stages_here else '提交绕过暂存区'),
              '请先单独执行暂存（git add / git rm / git mv），再单独执行 git commit；提交时不要带 -a、-o、-i、-p，'
              '也不要在 commit 后面写文件路径。\n'
              '拷问要看暂存以后的内容；暂存和提交写在一条命令里、或者提交时绕过暂存区，钩子看到的就不是最终要提交的东西。')

    name_status = parse_name_status(run_git(workdir, ['diff', '--cached', '--name-status', '-z', '-M']))
    if not name_status:
        return  # 什么都没暂存，提交本身会失败，不用拷问

    head = try_git(workdir, ['rev-parse', '-q', '--verify', 'HEAD']) or '无提交'
    staged = run_git(workdir, ['diff', '--cached', '--binary', '--no-color', '--no-ext-diff'])
    fingerprint = hashlib.sha256((head + '\n' + staged).encode('utf-8', 'replace')).hexdigest()
    git_dir = run_git(workdir, ['rev-parse', '--git-dir']).strip()
    marker_dir = os.path.join(workdir, git_dir, MARKER_DIR_NAME)
    marker = os.path.join(marker_dir, fingerprint)
    _prune_old_markers(marker_dir)
    if os.path.exists(marker):
        os.remove(marker)
        return  # 同一份暂存内容第二次：AI 已经回答过，放行
    os.makedirs(marker_dir, exist_ok=True)
    with open(marker, 'w', encoding='utf-8') as handle:
        handle.write(str(time.time()))
    block(('拷问', f'暂存 {len(name_status)} 个文件（{fingerprint[:8]}）'), build_questions(workdir, name_status))


def build_questions(workdir: str, name_status: list) -> str:
    config = guard_config.load()
    changes = collect_changes(workdir, staged=True, config=config)
    violations = find_violations(changes, config)
    wide = find_wide_lines(workdir, staged=True, config=config)
    listed = {change.path for change in changes}
    others = []
    for entry in name_status:
        if entry['path'] in listed:
            continue
        note = '（已删除）' if entry['status'] == 'D' else ''
        note += '' if config.is_source(entry['path']) else '（非源码，不计行数）'
        others.append(f'  {entry["path"]}{note}')
    asked = questions(config) + config.commit_questions
    if any(config.is_ui(entry['path']) for entry in name_status if entry['status'] != 'D'):
        asked.append(config.ui_question)

    lines = [f'【{HOOK_NAME}】{os.path.basename(workdir)} 的这次提交先停一下。', '', '本次暂存的源码文件（改前 → 改后）：']
    lines += [f'  {describe_change(change)}' for change in changes] or ['  （没有新增或修改的源码文件）']
    if others:
        lines += ['其他暂存的改动：', *others]
    if violations:
        detail = '；'.join(f'{v.change.path} {v.reason}' for v in violations)
        lines.append(f'\n行数检查不通过（git 提交前检查也会拦）：{detail}。先按职责拆开。')
    else:
        lines.append('\n行数检查：通过。')
    if wide:
        shown = '；'.join(describe_wide_line(entry) for entry in wide[:5])
        more = f' 等 {len(wide)} 行' if len(wide) > 5 else ''
        lines.append(f'行宽检查不通过（超过 {config.line_width} 个字符，git 提交前检查也会拦）：{shown}{more}。先按正常写法分行。')
    else:
        lines.append('行宽检查：通过。')
    lines += [
        '',
        '请逐条回答，写进给用户的提交报告，然后原样再执行一次这条提交命令（暂存内容不变时第二次放行）。',
        '每一问都要说出具体内容（文件名、职责、搜过的关键词、测试名），不能只答「是」「否」或「已检查」：',
    ]
    lines += [f'{index}. {question}' for index, question in enumerate(asked, start=1)]
    return '\n'.join(lines)


def _repo_of(path):
    """目录 → 仓库根目录的真实路径；不是 git 仓库返回 None（提交本身会失败，不归钩子管）；路径认不出返回 UNKNOWN"""
    if path is None:
        return UNKNOWN
    return toplevel(path)


def _prune_old_markers(marker_dir: str) -> None:
    """拷问过但没有再提交的记号，一天后清掉，不在 .git 里越攒越多。新旧按记号里写的创建时间算"""
    if not os.path.isdir(marker_dir):
        return
    cutoff = time.time() - DAY
    for name in os.listdir(marker_dir):
        path = os.path.join(marker_dir, name)
        try:
            with open(path, encoding='utf-8') as handle:
                created = float(handle.read().strip() or 0)
        except (OSError, ValueError):
            created = 0
        if created < cutoff:
            try:
                os.remove(path)
            except OSError:
                pass


def block(event_detail: tuple, message: str) -> None:
    event, detail = event_detail
    block_with(HOOK_NAME, event, detail, message)


if __name__ == '__main__':
    main()
