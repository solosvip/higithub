"""读懂一条 shell 命令里的 git / gh 调用。主线守卫和提交前拷问两个会话钩子共用。

按 shell 的引号、转义、heredoc 规则切词，再按 && || ; | & 换行和括号分段，逐段认出 cd 和 git / gh 调用。
所以提交说明里写了「git add」「-a」「git push origin main」不会被误判；git -c、--no-pager、
-C "带空格的路径"、cd ~/x、bash -c '...'、env X=1 git ... 都认得。
认不出的写法（路径里有变量或命令替换）目录记为 None，由钩子按「宁可拦下」处理。

只防手滑和没读规则，不防存心绕过：换个写法总能绕开，真正兜底的是 GitHub 上的锁。
"""
from __future__ import annotations

import os
import re
from typing import List, NamedTuple, Optional


class Call(NamedTuple):
    """一次 git / gh 调用。git 的 subcommand 是 commit、push 这类（全局选项已跳过）；gh 的是 api、repo、pr 这类。
    dir 是执行时所在的绝对路径，认不出时为 None。"""
    program: str
    dir: Optional[str]
    subcommand: str
    args: List[str]


STAGING_SUBCOMMANDS = {'add', 'rm', 'mv', 'stage'}
# git 全局选项里，值单独占一个词的
_GIT_GLOBAL_WITH_VALUE = {'-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env'}
# git commit 的选项里，值单独占一个词的（短选项写在一串里时，只有排在最后才会去取下一个词）
_COMMIT_SHORT_WITH_VALUE = set('mFCct')
_COMMIT_LONG_WITH_VALUE = {
    '--message', '--file', '--template', '--author', '--date', '--reuse-message', '--reedit-message',
    '--fixup', '--squash', '--cleanup', '--trailer', '--pathspec-from-file',
}
# 会把工作区内容直接提交进去、不看暂存区的写法；另外 commit 后面跟了文件路径也算
_BYPASS_SHORT = set('aoip')
_BYPASS_LONG = {'--all', '--only', '--include', '--interactive', '--patch'}
# 命令前面可能套着的前缀；bash -c "..." 里面的命令也要看
_PREFIX_COMMANDS = {'env', 'command', 'sudo', 'time', 'nohup', 'exec', 'nice'}
_SHELLS = {'bash', 'sh', 'zsh'}
_ENV_ASSIGNMENT = re.compile(r'^[A-Za-z_][A-Za-z0-9_]*=')


def list_calls(command: str, cwd: Optional[str]) -> List[Call]:
    """按出现顺序列出命令里每一次 git / gh 调用，带上执行时所在的目录"""
    calls: List[Call] = []
    current = cwd
    for words in split_segments(command):
        segment = _skip_prefixes(words)
        if not segment:
            continue
        program = os.path.basename(segment[0])
        if program == 'cd':
            current = resolve_dir(segment[1] if len(segment) > 1 else '~', current)
        elif program in _SHELLS:
            flag = next((i for i, word in enumerate(segment) if i > 0 and re.fullmatch(r'-[a-z]*c[a-z]*', word)), -1)
            if flag > 0 and flag + 1 < len(segment):
                calls.extend(list_calls(segment[flag + 1], current))
        elif program == 'git':
            call = _parse_git_call(segment[1:], current)
            if call is not None:
                calls.append(call)
        elif program == 'gh' and len(segment) > 1:
            calls.append(Call('gh', current, segment[1], segment[2:]))
    return calls


class CommitAnalysis(NamedTuple):
    commit_dirs: List[Optional[str]]
    staging_dirs: List[Optional[str]]
    bypasses_staging: bool


def analyze_commit(command: str, cwd: Optional[str]) -> CommitAnalysis:
    """提交前拷问用：在哪些目录提交、同一条命令里有没有先暂存、提交时会不会绕过暂存区"""
    commit_dirs, staging_dirs, bypass = [], [], False
    for call in list_calls(command, cwd):
        if call.program != 'git':
            continue
        if call.subcommand == 'commit':
            commit_dirs.append(call.dir)
            bypass = bypass or commit_bypasses_staging(call.args)
        elif call.subcommand in STAGING_SUBCOMMANDS:
            staging_dirs.append(call.dir)
    return CommitAnalysis(commit_dirs, staging_dirs, bypass)


def commit_bypasses_staging(args: List[str]) -> bool:
    i = 0
    while i < len(args):
        token = args[i]
        if token == '--':
            return i + 1 < len(args)
        if token.startswith('--'):
            name, has_value, _ = token.partition('=')
            if name in _BYPASS_LONG:
                return True
            if name in _COMMIT_LONG_WITH_VALUE and not has_value:
                i += 1
        elif token.startswith('-') and len(token) > 1:
            flags = token[1:]
            for j, flag in enumerate(flags):
                if flag in _BYPASS_SHORT:
                    return True
                if flag in _COMMIT_SHORT_WITH_VALUE:
                    if j == len(flags) - 1:
                        i += 1
                    break
        else:
            return True  # 不是选项、也不是选项的值：是要提交的文件路径
        i += 1
    return False


def resolve_dir(token: Optional[str], current: Optional[str]) -> Optional[str]:
    """认得 ~ 和 $HOME；其他变量和命令替换认不出，返回 None"""
    if current is None or token is None:
        return None
    home = os.path.expanduser('~')
    expanded = re.sub(r'^~(?=/|$)', lambda _: home, token)
    expanded = re.sub(r'^\$(HOME|\{HOME\})(?=/|$)', lambda _: home, expanded)
    if '$' in expanded or '`' in expanded:
        return None
    return os.path.normpath(os.path.join(current, expanded))


def _skip_env_assignments(words: List[str]) -> List[str]:
    i = 0
    while i < len(words) and _ENV_ASSIGNMENT.match(words[i]):
        i += 1
    return words[i:]


def _skip_prefixes(words: List[str]) -> List[str]:
    rest = _skip_env_assignments(words)
    while rest and rest[0] in _PREFIX_COMMANDS:
        rest = _skip_env_assignments(rest[1:])
    return rest


def _parse_git_call(tokens: List[str], cwd: Optional[str]) -> Optional[Call]:
    current = cwd
    i = 0
    while i < len(tokens) and tokens[i].startswith('-'):
        if tokens[i] == '-C':
            current = resolve_dir(tokens[i + 1] if i + 1 < len(tokens) else None, current)
        i += 2 if tokens[i] in _GIT_GLOBAL_WITH_VALUE else 1
    if i >= len(tokens):
        return None
    return Call('git', current, tokens[i], tokens[i + 1:])


def split_segments(text: str) -> List[List[str]]:
    """按 shell 规则切成若干段，每段是一个词列表。只处理钩子关心的写法：引号、反斜杠、分隔符、heredoc、重定向"""
    segments: List[List[str]] = []
    words: List[str] = []
    word: Optional[str] = None
    heredocs: List[tuple] = []
    drop_next = False  # 重定向的目标（> 后面的文件名、2>&1 里的 1）不是命令的参数，读完就扔

    def end_word():
        nonlocal word, drop_next
        if word is not None:
            if drop_next:
                drop_next = False
            else:
                words.append(word)
        word = None

    def end_segment():
        nonlocal words, drop_next
        end_word()
        drop_next = False
        if words:
            segments.append(words)
        words = []

    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if ch == "'":
            end = text.find("'", i + 1)
            stop = n if end == -1 else end
            word = (word or '') + text[i + 1:stop]
            i = stop
        elif ch == '"':
            j = i + 1
            buffer = ''
            while j < n and text[j] != '"':
                if text[j] == '\\' and j + 1 < n:
                    buffer += text[j + 1]
                    j += 2
                else:
                    buffer += text[j]
                    j += 1
            word = (word or '') + buffer
            i = j
        elif ch == '\\':
            if i + 1 < n and text[i + 1] != '\n':
                word = (word or '') + text[i + 1]
            i += 1
        elif ch == '\n':
            end_segment()
            i = _skip_heredoc_bodies(text, i + 1, heredocs) - 1
            heredocs = []
        elif ch == '<' and text[i + 1:i + 2] == '<' and text[i + 2:i + 3] != '<':
            end_word()
            i = _read_heredoc_delimiter(text, i + 2, heredocs) - 1
        elif ch in '<>' or text[i:i + 2] == '&>':
            # 重定向：> 文件、>> 文件、2>&1、&> 文件、< 文件、<<< 字符串。前面的文件描述符编号和后面的目标都不算参数
            if ch != '&' and word is not None and word.isdigit():
                word = None
            end_word()
            while i + 1 < n and text[i + 1] in '<>&|':
                i += 1
            drop_next = True
        elif ch in ';|&()':
            end_segment()
        elif ch in ' \t':
            end_word()
        else:
            word = (word or '') + ch
        i += 1
    end_segment()
    return segments


def _read_heredoc_delimiter(text: str, start: int, heredocs: List[tuple]) -> int:
    """读 <<EOF / <<'EOF' / <<-EOF 的结束标记；正文从下一个换行之后开始，由 _skip_heredoc_bodies 跳过"""
    j = start
    strip_tabs = text[j:j + 1] == '-'
    if strip_tabs:
        j += 1
    while j < len(text) and text[j] in ' \t':
        j += 1
    delimiter = ''
    while j < len(text) and not re.match(r'[\s;&|<>()]', text[j]):
        if text[j] not in '\'"':
            delimiter += text[j]
        j += 1
    heredocs.append((delimiter, strip_tabs))
    return j


def _skip_heredoc_bodies(text: str, start: int, heredocs: List[tuple]) -> int:
    pos = start
    for delimiter, strip_tabs in heredocs:
        while pos < len(text):
            end = text.find('\n', pos)
            line = text[pos:] if end == -1 else text[pos:end]
            pos = len(text) if end == -1 else end + 1
            if (line.lstrip('\t') if strip_tabs else line) == delimiter:
                break
    return pos
