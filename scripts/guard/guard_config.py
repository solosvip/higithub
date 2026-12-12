"""读 scripts/guard/guard.json，并回答「这个路径算不算源码 / 界面文件 / 文档、要不要查」。

行数、行宽、文档登记、提交前拷问都按这里分类，分类规则只写这一份，免得几处各认各的。
guard.json 读不了时直接报错、不退回默认值：配置坏了要让人看见，不能悄悄按另一套规则放行。
"""
from __future__ import annotations

import fnmatch
import json
import re
from pathlib import Path
from typing import List, Optional

ROOT = Path(__file__).resolve().parents[2]
CONFIG_PATH = Path(__file__).resolve().parent / 'guard.json'
# 改了界面文件时多问的那一句，项目没写 ui_question 时用它（设计提炼定的间距是 4 的倍数）
UI_QUESTION = '有没有写死颜色或尺寸（应引用 DESIGN.md 的令牌）？间距是不是在 4px 网格上？'


class GuardConfig:
    def __init__(self, raw: dict):
        def value(key):
            item = raw.get(key)
            if not isinstance(item, dict) or '值' not in item:
                raise ValueError(f'guard.json 里缺少「{key}」这一项（或缺它的「值」）')
            return item['值']

        self.source_extensions = {ext.lower() for ext in value('source_extensions')}
        self.ui_extensions = {ext.lower() for ext in value('ui_extensions')}
        self.skip_paths = list(value('skip_paths'))
        self.doc_extensions = {ext.lower() for ext in value('doc_extensions')}
        self.doc_map = [re.compile(pattern) for pattern in value('doc_map')]
        self.not_doc_paths = [re.compile(pattern) for pattern in value('not_doc_paths')]
        self.line_limit = int(value('line_limit'))
        self.shrink_only_from = int(value('shrink_only_from'))
        self.line_width = int(value('line_width'))
        self.exchange_dir = str(value('exchange_dir')).strip('/')
        self.keep_paths = [str(entry) for entry in value('keep_paths')]
        # 后加的几项，早先装的 guard.json 里没有：不写就按默认，免得升级前的项目一提交就被「配置缺项」拦下
        def optional(key, default, kind, shape):
            item = raw.get(key, {'值': default})
            if not isinstance(item, dict) or not isinstance(item.get('值'), kind):
                raise ValueError(f'guard.json 的「{key}」要写成「说明 + 值」，值是{shape}')
            return item['值']

        self.commit_questions = [str(question) for question in optional('commit_questions', [], list, '一句一问的列表')]
        self.ui_paths = [str(entry) for entry in optional('ui_paths', [], list, '路径的列表')]
        self.ui_question = optional('ui_question', UI_QUESTION, str, '一句话')
        self.test_dirs = [str(entry) for entry in optional('test_dirs', ['tests'], list, '目录的列表')]
        commands = optional('pre_commit_commands', [], list, '命令的列表')
        if not all(isinstance(command, list) and command and all(isinstance(word, str) for word in command) for command in commands):
            raise ValueError('guard.json 的「pre_commit_commands」每条命令要写成字符串列表，比如 ["npm", "run", "check:staged"]')
        self.pre_commit_commands = [list(command) for command in commands]

    # ── 分类：path 一律是相对项目根、用 / 分隔的路径（git 给的就是这种） ──

    def is_skipped(self, path: str) -> bool:
        parts = path.split('/')
        if 'node_modules' in parts or parts[0] == '.git':
            return True
        if self.exchange_dir and parts[0] == self.exchange_dir:
            return True
        return _listed(path, self.skip_paths)

    def is_source(self, path: str) -> bool:
        return _suffix(path) in self.source_extensions and not self.is_skipped(path)

    def is_ui(self, path: str) -> bool:
        return (_suffix(path) in self.ui_extensions or _listed(path, self.ui_paths)) and not self.is_skipped(path)

    def is_doc(self, path: str) -> bool:
        """是不是要查登记的文档（扩展名像文档、不在不查的路径里、也不是程序要读的清单）"""
        if _suffix(path) not in self.doc_extensions or self.is_skipped(path):
            return False
        return not any(pattern.fullmatch(path) for pattern in self.not_doc_paths)

    def is_kept(self, path: str) -> bool:
        """是不是留档文件（只许加、改、改名，不许删）"""
        return any(path.startswith(entry) if entry.endswith('/') else path == entry for entry in self.keep_paths)

    def doc_registered(self, path: str) -> bool:
        return any(pattern.fullmatch(path) for pattern in self.doc_map)


def _listed(path: str, entries: List[str]) -> bool:
    """路径在不在清单里：以 / 结尾的是整个目录，否则是单个文件或通配（* 可以跨目录）"""
    for entry in entries:
        if entry.endswith('/'):
            if path.startswith(entry):
                return True
        elif path == entry or fnmatch.fnmatchcase(path, entry):
            return True
    return False


def _suffix(path: str) -> str:
    name = path.rsplit('/', 1)[-1]
    dot = name.rfind('.')
    return name[dot:].lower() if dot > 0 else ''


_cache: Optional[GuardConfig] = None


def load(path: Optional[Path] = None) -> GuardConfig:
    """读配置；不传路径时读本目录的 guard.json，并在本进程里缓存"""
    global _cache
    if path is None and _cache is not None:
        return _cache
    target = path or CONFIG_PATH
    try:
        raw = json.loads(target.read_text(encoding='utf-8'))
        config = GuardConfig(raw)
    except (OSError, ValueError, TypeError, re.error) as error:
        raise RuntimeError(f'{target} 读不了或写得不对：{error}') from error
    if path is None:
        _cache = config
    return config


def from_dict(raw: dict) -> GuardConfig:
    """测试用：直接拿一份字典建配置"""
    return GuardConfig(raw)


def default_raw() -> dict:
    return json.loads(CONFIG_PATH.read_text(encoding='utf-8'))


__all__: List[str] = ['GuardConfig', 'load', 'from_dict', 'default_raw', 'ROOT', 'CONFIG_PATH']
