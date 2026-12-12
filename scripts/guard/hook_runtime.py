"""会话钩子的公共件：读标准输入、认出要执行的命令、拦下时留记录。

主线守卫、提交前拷问、会话开始体检和 git 钩子入口共用，免得各写一份、
Claude Code 与 Codex 的输入写法认得不一致、日志格式各记各的。
"""
from __future__ import annotations

import datetime
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TRIGGER_LOG = ROOT / 'docs' / 'agents' / '钩子触发日志.log'
REMINDER = '若本次因此发现并修正了具体问题，在 docs/agents/钩子登记册.md 本钩子名下追加一行：日期＋拦住了什么'


def utf8_stdio() -> None:
    """标准输出、错误一律按 UTF-8 写。

    钩子运行时的环境变量常常是空的，Python 可能按 ASCII 输出，一写中文就报错退出——
    退出码不是 2，Claude Code 和 Codex 只当「钩子出错」放行，守卫就静默失效了。
    """
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, 'reconfigure'):
            stream.reconfigure(encoding='utf-8', errors='replace')


def read_hook_input() -> dict:
    try:
        data = sys.stdin.buffer.read().decode('utf-8', 'replace')
        payload = json.loads(data or '{}')
        return payload if isinstance(payload, dict) else {}
    except (ValueError, OSError):
        return {}


def command_of(payload: dict) -> str:
    """要执行的整条命令。Claude Code 给字符串；Codex 可能给数组（形如 ["bash", "-lc", "git commit ..."]）。

    配置里已经只让 Bash 工具触发，这里不再按工具名筛：工具名各家叫法不一，按名字筛容易把真命令漏掉。
    """
    tool_input = payload.get('tool_input')
    if not isinstance(tool_input, dict):
        return ''
    raw = tool_input.get('command', tool_input.get('cmd'))
    if isinstance(raw, list):
        words = [str(word) for word in raw]
        if len(words) >= 3 and words[0].endswith('sh') and words[1].startswith('-'):
            return ' '.join(words[2:])
        return ' '.join(words)
    return raw if isinstance(raw, str) else ''


def cwd_of(payload: dict) -> str:
    cwd = payload.get('cwd')
    return cwd if isinstance(cwd, str) and cwd else os.getcwd()


def append_trigger_log(hook_name: str, event: str, detail: str) -> None:
    """每次拦下都记一行（AGENTS.md E 段），给项目复盘当分母：「日期 时间｜钩子名｜事件｜触发对象」。
    这个文件不进 git（docs/agents/.gitignore 里写了）"""
    TRIGGER_LOG.parent.mkdir(parents=True, exist_ok=True)
    now = datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    clean = ' '.join(str(detail).split())
    with open(TRIGGER_LOG, 'a', encoding='utf-8') as handle:
        handle.write(f'{now}｜{hook_name}｜{event}｜{clean}\n')


def safe_log(hook_name: str, event: str, detail: str) -> None:
    try:
        append_trigger_log(hook_name, event, detail)
    except OSError:
        pass  # 日志写不进去不影响拦截本身


def block_with(hook_name: str, event: str, detail: str, message: str, exit_code: int = 2) -> None:
    """记一行日志，把说明（末尾带登记那句话）写到 stderr 并退出。

    会话钩子用退出码 2：Claude Code 与 Codex 都会拦下这条命令，并把说明交给 AI。git 钩子用 1。
    """
    safe_log(hook_name, event, detail)
    sys.stderr.write(f'{message}\n\n{REMINDER}\n')
    sys.stderr.flush()
    sys.exit(exit_code)
