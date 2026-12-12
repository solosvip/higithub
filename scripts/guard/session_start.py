#!/usr/bin/env python3
"""会话开始体检（Claude Code 的 SessionStart 钩子；登记在 docs/agents/钩子登记册.md）。

每次开会话做两件事，结果写到标准输出（Claude Code 会把它交给 AI），永远退出 0、不挡开会话：
  ① 本机 git 钩子没启用就启用（git config core.hooksPath .githooks）：git 自己的钩子目录不随仓库走，
     新克隆的副本里是空的；指向仓库里的 .githooks/，开一次会话就生效，不靠谁记得去配。
     如果 core.hooksPath 已经被别的工具（比如 husky）设成别的目录，不擅自改，只提醒。
  ② 只读核对 GitHub 上 main 的锁（github_lock.py），一致输出一行；不一致输出醒目警告，让 AI 先告诉用户；
     没装 gh、没登录、没网、还没有远端仓库，都说明「没能核对」，不报错。
Codex 的配置里没有会话开始，那边靠 git 钩子和 GitHub 上的锁兜底。
"""
from __future__ import annotations

import os
import stat
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # 用 python3 -I 启动时也找得到同目录的模块

try:  # 自己的模块坏了也不能让开会话报错：记下错误，main 里说出来，照样退出 0
    import github_lock
    from guard_git import run_git, toplevel, try_git
    from hook_runtime import REMINDER, ROOT, safe_log
    IMPORT_ERROR = None
except Exception as import_error:  # noqa: BLE001
    IMPORT_ERROR = import_error

HOOK_NAME = 'GitHub 锁体检'  # 和 docs/agents/钩子登记册.md 里的标题一致，复盘时按它数触发次数
HOOKS_DIR = '.githooks'
GIT_HOOKS = ('pre-commit', 'prepare-commit-msg', 'pre-push')


def ensure_git_hooks(root=None) -> list:
    root = root or ROOT
    top = toplevel(root)
    if top is None:
        return ['本机 git 钩子：这里还不是 git 仓库，先不启用（git init 之后，下次开会话会自动启用）。']
    if top != os.path.realpath(str(root)):
        # 本目录只是被放在别的 git 仓库里面：不去改那个仓库的配置
        return [f'本机 git 钩子：项目目录不是 git 仓库的根目录（仓库根是 {top}），没有启用。']
    hooks_dir = os.path.join(str(root), HOOKS_DIR)
    if not os.path.isdir(hooks_dir):
        return [f'⚠ 本机 git 钩子：项目里没有 {HOOKS_DIR}/ 目录，main 上的提交和推送在 git 这一层没人拦。请告诉用户。']
    lines = []
    fixed = []
    for name in GIT_HOOKS:
        path = os.path.join(hooks_dir, name)
        if os.path.isfile(path) and not os.access(path, os.X_OK):
            os.chmod(path, os.stat(path).st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
            fixed.append(name)
    if fixed:
        lines.append(f'本机 git 钩子：{"、".join(fixed)} 没有可执行权限（git 会悄悄跳过它），已补上；这个权限变化要提交进仓库。')
    current = try_git(root, ['config', '--get', 'core.hooksPath'])
    if not current:
        run_git(root, ['config', 'core.hooksPath', HOOKS_DIR])
        lines.append(f'本机 git 钩子：已启用（git config core.hooksPath {HOOKS_DIR}）。之后 main 上的提交、对 main 的推送、'
                     '超行数和超行宽的提交，git 这一层都会拦。')
    elif current != HOOKS_DIR:
        lines.append(f'⚠ 本机 git 钩子：core.hooksPath 现在是「{current}」（可能是别的工具设的），没有自动改成 {HOOKS_DIR}，'
                     f'所以 {HOOKS_DIR}/ 里的检查现在不生效。请先告诉用户，商定怎么合并两套钩子。')
    return lines


def lock_lines(root=None) -> list:
    code, detail = github_lock.check(root or ROOT)
    text = github_lock.report(code, detail)
    if code == 1:
        safe_log(HOOK_NAME, '锁不对', '；'.join(detail))
        text += f'\n{REMINDER}'
    elif code == 2:
        safe_log(HOOK_NAME, '没能核对', detail[0] if detail else '')
    return [text]


def main() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, 'reconfigure'):
            stream.reconfigure(encoding='utf-8', errors='replace')
    if IMPORT_ERROR is not None:
        print(f'会话开始体检没能运行（护栏脚本自身出错：{IMPORT_ERROR}）。不影响开工，请把这条报错告诉用户。')
        sys.exit(0)
    lines = []
    for step, label in ((ensure_git_hooks, '本机 git 钩子'), (lock_lines, 'GitHub 锁体检')):
        try:
            lines.extend(step())
        except Exception as error:  # noqa: BLE001
            # 体检自己出错也不能挡开会话；把错写出来，让 AI 告诉用户
            lines.append(f'{label}：没能完成（体检脚本自身出错：{error}）。不影响开工，请把这条报错告诉用户。')
    if lines:
        print('\n'.join(lines))
    sys.exit(0)


if __name__ == '__main__':
    main()
