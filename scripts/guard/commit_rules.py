"""这次改动里不该有的东西（AGENTS.md A、D、G 段）。git 提交前检查和 CI 检查入口都调这里。

三条，都是一旦漏过去、事后很难补救或很难发现的：
- 密钥：加进来的行里像密钥的（私钥、常见 API 令牌、机器人 webhook 的 key）。密钥进了 git 历史，删掉文件也还在历史里，
  只能作废重发。确实不是密钥的（测试里的假值），在同一行写上「不是密钥」就放过。
- 调试标记：修 bug 时临时加的调试输出一律带 DEBUG_MARKER，收尾一搜就能删干净；加进源码的行里还有它，说明没删干净。
- 留档文件：guard.json 的 keep_paths（架构决策、规格与工单）只许加、改、改名，不许删：
  完工的工单标已完成、不删，以后才查得到当时为什么这么做。
"""
from __future__ import annotations

import re
from typing import List

import guard_config
from guard_git import added_lines, deleted_paths

# 拆成两半写：这个文件自己被提交时，不能被自己拦下
DEBUG_MARKER = '临时' + '调试'
NOT_SECRET = '不是' + '密钥'
SHOWN = 20

SECRET_PATTERNS = [
    (re.compile(r'-----BEGIN [A-Z ]*PRIVATE KEY-----'), '私钥'),
    (re.compile(r'\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}'), 'API 密钥（sk- 开头）'),
    (re.compile(r'\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})'), 'GitHub 令牌'),
    (re.compile(r'\bAKIA[0-9A-Z]{16}\b'), 'AWS 访问密钥'),
    (re.compile(r'\bxox[abprs]-[A-Za-z0-9-]{10,}'), 'Slack 令牌'),
    (re.compile(r'\bAIza[0-9A-Za-z_-]{35}\b'), 'Google API 密钥'),
    (re.compile(r'webhook\S*[?&]key=[0-9A-Za-z-]{20,}', re.I), '机器人 webhook 的 key'),
]


def find_problems(cwd, staged: bool = False, base: str = '', config=None, commit: str = '') -> List[str]:
    """口径同 guard_git.diff_against：staged=True 查暂存区（提交前），commit=提交 查这一个提交（CI 逐个提交查），
    否则查工作区对比 base"""
    config = config or guard_config.load()
    problems = []
    for path, number, text in added_lines(cwd, staged=staged, base=base, commit=commit):
        if config.is_skipped(path):
            continue
        for pattern, kind in SECRET_PATTERNS:
            if pattern.search(text) and NOT_SECRET not in text:
                problems.append(f'{path} 第 {number} 行像是{kind}')
                break
        if DEBUG_MARKER in text and config.is_source(path):
            problems.append(f'{path} 第 {number} 行带着「{DEBUG_MARKER}」')
    problems += [f'{path}：删掉了留档文件' for path in deleted_paths(cwd, staged=staged, base=base, commit=commit) if config.is_kept(path)]
    return problems


def rule_text() -> str:
    return ('规则：密钥只放进 .env 一类不进 git 的文件（已经进了 git 的密钥要作废重发，不能只删文件）；'
            f'测试里的假值在同一行写「{NOT_SECRET}」放过。'
            f'修 bug 时带「{DEBUG_MARKER}」的调试输出收尾删干净。'
            '架构决策、规格与工单只许加、改、改名（工单完工标已完成），不许删；确实要删的先问用户。')
