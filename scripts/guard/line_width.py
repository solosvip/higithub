"""代码行宽规则的唯一实现（AGENTS.md E 段：检查管住的规矩写在报错里）。

规则：新写或改动的源码行不得超过上限（默认 160 个字符）。只查这次加进来的行，原有的长行不动就不拦，改到它就得排短。
为什么：把很多代码压进一行，行数规则就拦不住，人和 AI 也读不了、改不了。
放过的只有拆不开的长串：网址、data: 数据、很长的编码串（哈希、base64 之类）。
和行数检查同时跑：git 提交前检查、提交前拷问、CI 检查入口都调这里。数字在 scripts/guard/guard.json。
"""
from __future__ import annotations

import re
from typing import List, NamedTuple, Optional

import guard_config
from guard_git import added_lines, run_git, split_z

_UNSPLITTABLE = re.compile(r'(?:https?://|data:)\S{40,}|[A-Za-z0-9+/=_-]{80,}')


class WideLine(NamedTuple):
    path: str
    line: int
    width: int


def line_width(text: str) -> int:
    """按字符数算（一个汉字算一个），和编辑器状态栏里的「列」一致"""
    return len(text[:-1] if text.endswith('\r') else text)


def is_too_wide(text: str, limit: int) -> bool:
    return line_width(text) > limit and not _UNSPLITTABLE.search(text)


def find_wide_lines(cwd, staged: bool = False, base: str = '', config=None, commit: str = '') -> List[WideLine]:
    """找出加进来的超宽行。三种口径：

    - staged=True：暂存区对比上一个提交（git 提交前检查、提交前拷问）
    - commit=提交：这个提交对比它的上一个提交（CI 逐个提交查）
    - base=提交：工作区对比这个提交，含还没加进 git 的新文件（本机查还没提交的改动）
    """
    config = config or guard_config.load()
    added = added_lines(cwd, staged=staged, base=base, commit=commit)
    if not staged and not commit:
        for path in split_z(run_git(cwd, ['ls-files', '--others', '--exclude-standard', '-z'])):
            if not config.is_source(path):
                continue
            try:
                with open(f'{cwd}/{path}', 'rb') as handle:
                    text = handle.read().decode('utf-8', 'replace')
            except OSError:
                continue
            added.extend((path, number, line) for number, line in enumerate(text.split('\n'), start=1))
    return [WideLine(path, number, line_width(text)) for path, number, text in added
            if config.is_source(path) and is_too_wide(text, config.line_width)]


def describe_wide_line(entry: WideLine) -> str:
    """「src/a.py 第 12 行：1552 个字符」"""
    return f'{entry.path} 第 {entry.line} 行：{entry.width} 个字符'


def rule_text(config=None) -> str:
    config = config or guard_config.load()
    return (f'规则：新写或改动的源码行不得超过 {config.line_width} 个字符（AGENTS.md E 段），网址、data: 数据、长编码串除外。\n'
            '把压在一行里的代码按正常写法分行（一个属性、一个参数、一条语句各占一行），不要靠删空格凑字数。')
