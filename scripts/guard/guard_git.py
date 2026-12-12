"""在指定目录执行 git 并取回输出。护栏的各个脚本共用这一个入口。

输出一律按 UTF-8 解码，不看系统语言设置：钩子运行时的环境变量常常是空的，
按系统设置解码会把中文文件名弄成乱码，甚至直接报错，钩子就静默失效了。
"""
from __future__ import annotations

import os
import re
import subprocess
from typing import List, Optional, Tuple


class GitError(RuntimeError):
    pass


def run_git(cwd, args: List[str], input_text: Optional[str] = None, timeout: Optional[float] = None) -> str:
    result = subprocess.run(
        ['git', *args],
        cwd=str(cwd),
        input=input_text.encode('utf-8') if input_text is not None else None,
        stdin=None if input_text is not None else subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=timeout,
    )
    if result.returncode != 0:
        message = result.stderr.decode('utf-8', 'replace').strip()
        raise GitError(f'git {" ".join(args)} 失败：{message}')
    return result.stdout.decode('utf-8', 'replace')


def try_git(cwd, args: List[str]) -> Optional[str]:
    """失败时返回 None（例如目录不是 git 仓库、提交不存在），由调用方决定怎么办"""
    try:
        return run_git(cwd, args).strip()
    except (GitError, OSError):
        return None


def common_dir(path) -> Optional[str]:
    """仓库存放处（git 公共目录）的真实路径。

    主目录和它另开的 worktree 指向同一处，按它认「是不是同一个仓库」。不是 git 仓库返回 None。
    先用 --path-format=absolute（git 2.31 起才有）；老 git 不认，就自己把相对路径接到目录上。
    """
    if not os.path.isdir(str(path)):
        return None
    found = try_git(path, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
    if not found:
        found = try_git(path, ['rev-parse', '--git-common-dir'])
        if found and not os.path.isabs(found):
            found = os.path.join(str(path), found)
    return os.path.realpath(found) if found else None


def toplevel(path) -> Optional[str]:
    if not os.path.isdir(str(path)):
        return None
    found = try_git(path, ['rev-parse', '--show-toplevel'])
    return os.path.realpath(found) if found else None


def has_commit(cwd, rev: str) -> bool:
    return try_git(cwd, ['rev-parse', '--verify', '-q', f'{rev}^{{commit}}']) is not None


def current_branch(cwd) -> Optional[str]:
    """当前所在的分支名；游离状态（detached HEAD）返回 None。还没有任何提交时也返回分支名"""
    return try_git(cwd, ['symbolic-ref', '--short', '-q', 'HEAD']) or None


def empty_tree(cwd) -> str:
    """git 的空树：仓库还没有任何提交时，拿它当「上一个提交」。现算而不写死，SHA-256 仓库也对"""
    return run_git(cwd, ['hash-object', '-t', 'tree', os.devnull]).strip()


def split_z(output: str) -> List[str]:
    return [item for item in output.split('\0') if item]


def parse_name_status(output: str) -> List[dict]:
    """解析 --name-status -z：普通改动是「状态\\0路径\\0」，改名和复制是「R100\\0原路径\\0新路径\\0」。

    复制只在用户把 diff.renames 设成 copies 时出现，按新文件处理。
    返回 [{'status': 'A'|'M'|'D'|'R'|..., 'path': 新路径, 'old_path': 原路径或 None}]
    """
    tokens = split_z(output)
    entries = []
    i = 0
    while i < len(tokens):
        status = tokens[i]
        if status[0] in 'RC':
            if status[0] == 'R':
                entries.append({'status': 'R', 'old_path': tokens[i + 1], 'path': tokens[i + 2]})
            else:
                entries.append({'status': 'A', 'old_path': None, 'path': tokens[i + 2]})
            i += 3
        else:
            entries.append({'status': status[0], 'path': tokens[i + 1], 'old_path': None})
            i += 2
    return entries


def list_files(cwd, include_ignored: bool = False) -> List[str]:
    """仓库里的文件：已跟踪的 + 还没加进 git、也没被忽略的（本机检查时新文件也要查）。

    include_ignored：再加上被 .gitignore 忽略的（整个被忽略的目录只算一条，不展开），规则文件检查用——
    CLAUDE.local.md 这类文件通常被忽略，但照样会被 Claude Code 读到。
    """
    files = split_z(run_git(cwd, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']))
    if include_ignored:
        ignored = run_git(cwd, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'])
        files += [path for path in split_z(ignored) if not path.endswith('/')]
    seen = set()
    result = []
    for path in files:
        if path not in seen and os.path.isfile(os.path.join(str(cwd), path)):
            seen.add(path)
            result.append(path)
    return result


def diff_against(cwd, staged: bool = False, base: str = '', commit: str = '') -> List[str]:
    """git diff 比的是什么：staged=True 是暂存区对比上一个提交（提交前检查）；commit=提交 是这个提交对比它的
    上一个提交（CI 逐个提交查；仓库的第一个提交对比空树）；否则是工作区对比 base（没给 base 或找不到这个提交时
    对比空树，等于全部算新加的）"""
    if commit:
        parent = f'{commit}^'
        return [parent if has_commit(cwd, parent) else empty_tree(cwd), commit]
    if staged:
        return ['--cached', 'HEAD' if has_commit(cwd, 'HEAD') else empty_tree(cwd)]
    return [base if base and has_commit(cwd, base) else empty_tree(cwd)]


def added_lines(cwd, staged: bool = False, base: str = '', commit: str = '') -> List[tuple]:
    """这次加进来的每一行：[(路径, 行号, 内容)]，口径见 diff_against。还没加进 git 的新文件不在里面"""
    # 前缀写明 a/ b/：用户全局配置里设了 diff.noprefix 或 diff.mnemonicPrefix 时，git 给的前缀会变，路径就认错了
    diff = run_git(cwd, ['-c', 'core.quotePath=false', 'diff', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '-M',
                         '--src-prefix=a/', '--dst-prefix=b/', *diff_against(cwd, staged, base, commit)])
    return parse_added_lines(diff)


def deleted_paths(cwd, staged: bool = False, base: str = '', commit: str = '') -> List[str]:
    """这次删掉的文件（改名不算删），口径见 diff_against"""
    output = run_git(cwd, ['diff', '--name-status', '-z', '-M', '--no-color', *diff_against(cwd, staged, base, commit)])
    return [entry['path'] for entry in parse_name_status(output) if entry['status'] == 'D']


def commits_since(cwd, base: str) -> List[Tuple[str, str]]:
    """base 之后到 HEAD 的提交，从早到晚：[(提交号, 提交说明)]。合并提交不算：它没有自己写的改动，带进来的提交各查各的"""
    tokens = run_git(cwd, ['log', '--reverse', '--topo-order', '--no-merges', '--format=%H%x00%B%x00', f'{base}..HEAD']).split('\0')
    return [(tokens[i].strip(), tokens[i + 1]) for i in range(0, len(tokens) - 1, 2) if tokens[i].strip()]


def parse_added_lines(diff: str) -> List[tuple]:
    """读 git diff -U0 的输出，取出每一条加进来的行和它在新文件里的行号：[(路径, 行号, 内容)]"""
    added = []
    path: Optional[str] = None
    in_header = False
    number = 0
    for raw in diff.split('\n'):
        if raw.startswith('diff --git '):
            in_header = True
            path = None
        elif in_header and raw.startswith('+++ '):
            path = _target_path(raw[4:])
        elif raw.startswith('@@'):
            in_header = False
            match = re.search(r'\+(\d+)', raw)
            number = int(match.group(1)) if match else 0
        elif not in_header and path and raw.startswith('+'):
            added.append((path, number, raw[1:]))
            number += 1
    return added


def _target_path(text: str) -> Optional[str]:
    """「+++ b/路径」里的路径；删除的文件是 /dev/null。路径里有引号、制表符这类字符时 git 会加引号转义"""
    text = text.rstrip('\t')
    if text == '/dev/null':
        return None
    if text.startswith('"') and text.endswith('"'):
        text = _c_unquote(text[1:-1])
    return text[2:] if text.startswith('b/') else text


def _c_unquote(text: str) -> str:
    """还原 git 的 C 风格转义（\\t \\n \\" \\\\ 和 \\ooo 八进制字节）"""
    out = bytearray()
    i = 0
    simple = {'a': 7, 'b': 8, 't': 9, 'n': 10, 'v': 11, 'f': 12, 'r': 13, '"': 34, '\\': 92}
    while i < len(text):
        ch = text[i]
        if ch == '\\' and i + 1 < len(text):
            nxt = text[i + 1]
            if nxt in simple:
                out.append(simple[nxt])
                i += 2
                continue
            if re.fullmatch(r'[0-7]{3}', text[i + 1:i + 4] or ''):
                out.append(int(text[i + 1:i + 4], 8))
                i += 4
                continue
        out.extend(ch.encode('utf-8'))
        i += 1
    return out.decode('utf-8', 'replace')
