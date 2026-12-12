#!/usr/bin/env python3
"""主线守卫（会话钩子；登记在 docs/agents/钩子登记册.md）。

挂在 AI 执行命令之前：Claude Code 的 .claude/settings.json、Codex 的 .codex/hooks.json，
都是 PreToolUse 钩子、匹配 Bash，从标准输入拿到这次要执行的命令（tool_input.command，目录在 cwd）。
拦下会让 main 被直接改动的命令——在 main 上提交、向 main 推送——和改 GitHub 设置的写命令
（退出码 2，说明写到 stderr，AI 看得到，说明里写了该怎么做）。判定规则在 main_guard.py，
这里只负责读输入、问 git 当前在哪个分支、拦下并留记录。
两处例外：仓库还没有任何提交时的第一次提交放行；远端还没有 main 时的第一次推送放行
（用 git ls-remote 查，限时 8 秒，查不到按拦处理）。
范围：同一仓库的 worktree 和主目录算同一个仓库（按 git 公共目录认）；别的仓库的命令不管。
"""
from __future__ import annotations

import os
import re
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # 用 python3 -I 启动时也找得到同目录的模块

from guard_git import common_dir, current_branch, has_commit, try_git  # noqa: E402
from hook_runtime import ROOT, block_with, command_of, cwd_of, read_hook_input, utf8_stdio  # noqa: E402
from main_guard import PROTECTED, judge_command  # noqa: E402

HOOK_NAME = '主线守卫'
LS_REMOTE_TIMEOUT = 8


class GitEnv:
    """judge_command 要的「现场」：都问真的 git"""

    def __init__(self, cwd: str):
        self.cwd = cwd
        self._this_repo = common_dir(ROOT)

    def branch_of(self, path):
        return current_branch(path)

    def branch_exists(self, path, name):
        return try_git(path, ['show-ref', '--verify', '--quiet', f'refs/heads/{name}']) is not None

    def is_this_repo(self, path):
        return self._this_repo is not None and common_dir(path) == self._this_repo

    def has_commits(self, path):
        return has_commit(path, 'HEAD')

    def remote_lacks_main(self, path, remote):
        """确认远端还没有 main 才返回 True；没网、超时、要输密码、远端不存在，一律 False（按拦处理）"""
        remote = remote or self._default_remote(path)
        env = dict(os.environ, GIT_TERMINAL_PROMPT='0')
        try:
            result = subprocess.run(['git', 'ls-remote', remote, f'refs/heads/{PROTECTED}'], cwd=path, env=env,
                                    stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                    timeout=LS_REMOTE_TIMEOUT)
        except (OSError, subprocess.TimeoutExpired):
            return False
        if result.returncode != 0:
            return False
        lines = result.stdout.decode('utf-8', 'replace').splitlines()
        return not any(line.endswith(f'\trefs/heads/{PROTECTED}') for line in lines)

    @staticmethod
    def _default_remote(path):
        branch = current_branch(path) or PROTECTED
        for key in (f'branch.{branch}.pushRemote', 'remote.pushDefault', f'branch.{branch}.remote'):
            value = try_git(path, ['config', '--get', key])
            if value:
                return value
        return 'origin'


def main() -> None:
    utf8_stdio()
    payload = read_hook_input()
    command = command_of(payload)
    if not re.search(r'\b(git|gh)\b', command):
        sys.exit(0)
    try:
        verdict = judge_command(command, GitEnv(cwd_of(payload)))
    except Exception as error:  # noqa: BLE001
        # 认出命令里有 git / gh 以后自己出的错，宁可拦下也不悄悄放过：拦下时用户和 AI 都看得见
        first_line = str(error).split('\n')[0]
        block_with(HOOK_NAME, '钩子出错', first_line, f'主线守卫钩子自身出错：{error}\n请把这条报错告诉用户，修好钩子再继续。')
        return
    if verdict:
        block_with(HOOK_NAME, verdict.event, verdict.detail, verdict.message)
    sys.exit(0)


if __name__ == '__main__':
    main()
