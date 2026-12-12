"""文档登记检查和规则文件检查（AGENTS.md D 段）。纯函数：输入文件清单，输出报红的话。

文档登记：仓库里的文档类文件必须命中文档地图（scripts/guard/guard.json 的 doc_map），
否则报红——每类内容只有一个家，不许随手另起长期文档。
规则文件：项目里和它的每一层上级目录里出现 CLAUDE.md、.claude/CLAUDE.md、CLAUDE.local.md 报红（路径上有任何一个，
Claude Code 就不再读 AGENTS.md）；所有 AGENTS.md 合计超过 32KB 报红（Codex 只读前 32KB，超出部分直接丢掉）。
会话钩子（AGENTS.md E 段）：项目级配置里接的每个钩子脚本，都要在钩子登记册登记，都要记触发日志、提醒末尾带登记战绩那句
（Python 钩子经 hook_runtime.py 写就自动做到）。复盘时拿触发次数和战绩判钩子的去留，漏一个就判不了。
"""
from __future__ import annotations

import json
import os
import re
from typing import Callable, Dict, Iterable, List, Optional

import guard_config

AGENTS_LIMIT = 32 * 1024
_FORBIDDEN_NAMES = {'claude.md', 'claude.local.md'}
_ANCESTOR_FILES = ('CLAUDE.md', os.path.join('.claude', 'CLAUDE.md'), 'CLAUDE.local.md')


def unregistered_docs(paths: Iterable[str], config=None) -> List[str]:
    config = config or guard_config.load()
    problems = []
    for path in paths:
        if config.is_doc(path) and not config.doc_registered(path):
            problems.append(f'{path}：不在文档地图里。每类内容只有一个家：先看 AGENTS.md D 段的表里有没有它该去的地方；'
                            '确实要新建一类，先向用户说明为什么放不下、用户同意后，'
                            '登记进 AGENTS.md H 段「文档地图补充」和 scripts/guard/guard.json 的 doc_map')
    return problems


def rule_file_problems(paths: Iterable[str], size_of: Callable[[str], int]) -> List[str]:
    """paths 要包含被 .gitignore 忽略的文件：CLAUDE.local.md 通常被忽略，但照样会被读到"""
    problems = []
    total = 0
    agents = []
    for path in paths:
        name = path.rsplit('/', 1)[-1]
        # 按不分大小写比：macOS 的磁盘默认不分大小写，claude.md 一样会被当成 CLAUDE.md 读到
        if name.lower() in _FORBIDDEN_NAMES:
            problems.append(f'{path}：项目里不能放这个文件（有它 Claude Code 就不再读 AGENTS.md），规则只写在 AGENTS.md')
        if name == 'AGENTS.md':
            agents.append(path)
            total += size_of(path)
    if total > AGENTS_LIMIT:
        problems.append(f'AGENTS.md 合计 {total} 字节（{"、".join(agents)}），超过 {AGENTS_LIMIT} 字节：'
                        'Codex 只读前 32KB，超出部分不报错、直接丢掉。把细节挪进文档地图里对应的文档，AGENTS.md 只留指向它的一句')
    return problems


def ancestor_rule_file_problems(root: str, exists: Callable[[str], bool]) -> List[str]:
    """项目根的每一层上级目录，一直到最上一层：仓库的文件清单看不到它们，Claude Code 却一样会因此不读 AGENTS.md"""
    problems = []
    current = os.path.abspath(root)
    while os.path.dirname(current) != current:
        current = os.path.dirname(current)
        for name in _ANCESTOR_FILES:
            path = os.path.join(current, name)
            if exists(path):
                problems.append(f'{path}：项目的上级目录里有这个文件，Claude Code 会因此不读 AGENTS.md。它在项目外面，'
                                '先问用户再删或改名；里面独有的规则搬进 AGENTS.md')
    return problems


HOOK_CONFIGS = ('.claude/settings.json', '.codex/hooks.json')
HOOK_REGISTRY = 'docs/agents/钩子登记册.md'
_REMINDER_KEY = '本钩子名下追加一行'
_SCRIPT = re.compile(r'[^\s"\';|&()]+\.(?:py|mjs|cjs|js|sh|ts)')
_PROJECT_VAR = re.compile(r'^\$(?:\{(?!HOME\})\w+\}|(?!HOME/)\w+)/')


def hook_scripts(config_text: str) -> List[str]:
    """一份会话钩子配置里接的、在项目里的脚本（相对项目根）。$CLAUDE_PROJECT_DIR/ 这类开头去掉；项目外的不算"""
    found = []
    for command in _commands(json.loads(config_text)):
        for token in _SCRIPT.findall(command):
            path = _PROJECT_VAR.sub('', token).removeprefix('./')
            if not path.startswith(('/', '~', '$')) and path not in found:
                found.append(path)
    return found


def hook_problems(configs: Dict[str, str], registry: Optional[str], read_script: Callable[[str], Optional[str]]) -> List[str]:
    """configs：配置路径 → 内容；registry：钩子登记册全文（没有就 None）；read_script：脚本路径 → 内容（没有就 None）"""
    problems, scripts = [], []
    for path, text in configs.items():
        try:
            scripts += [script for script in hook_scripts(text) if script not in scripts]
        except ValueError as error:
            problems.append(f'{path} 不是合法的 JSON，会话钩子全部不生效：{error}')
    for script in scripts:
        if registry is None or script not in registry:
            problems.append(f'{script}：会话钩子没在 {HOOK_REGISTRY} 登记。照登记册里的格式写一节：触发条件、出生、户口，战绩和判决先空着')
        body = read_script(script)
        if body is None:
            problems.append(f'{script}：会话钩子配置里接了它，文件却不存在')
        elif script.endswith('.py'):
            if 'hook_runtime' not in body:
                problems.append(f'{script}：没经 scripts/guard/hook_runtime.py 写。用它拦下或提醒，才会自动记触发日志、在提醒末尾带上登记战绩那句')
        elif '钩子触发日志' not in body or _REMINDER_KEY not in body:
            problems.append(f'{script}：要向 docs/agents/钩子触发日志.log 追加触发记录，提醒末尾要带「…在 {HOOK_REGISTRY} {_REMINDER_KEY}…」那句')
    return problems


def _commands(node) -> Iterable[str]:
    if isinstance(node, dict):
        for key, value in node.items():
            if key == 'command' and isinstance(value, str):
                yield value
            else:
                yield from _commands(value)
    elif isinstance(node, list):
        for item in node:
            yield from _commands(item)
