#!/usr/bin/env python3
"""检查入口：一条命令跑全部检查。GitHub 上每个 PR 和每次推 main 自动跑（.github/workflows/check.yml）。

用法：python3 scripts/check.py [--base <git 提交号>] [--lines-only]
  --base  对比的基准提交（PR 的目标分支）。给了：基准之后的每个提交各自和它的上一个提交比（合并不压缩，
          main 上每个提交都是回退点），本机还没提交的改动和 HEAD 比；行数按「改前 → 改后」比（超过 500 行的
          只许变短），行宽只查加进来的行。没给：这两样跳过。
          给不给都把全部源码文件过一遍行数硬线（不超过 900 行），没改过的老文件也查。
  --lines-only  只跑 ①② 两项，几秒钟：部署、发版前拿上次上线的版本当 --base 对账，拦住绕过提交前检查的提交。
检查项：① 文件行数 ② 行宽 ③ 不该提交的内容（密钥、调试标记、删留档文件） ④ 文档登记 ⑤ 规则文件 ⑥ 会话钩子登记
        ⑦ 锁约定自洽 ⑧ 本项目自己的检查 ⑨ 自动测试（tests/ 下的 unittest，目录可在 guard.json 的 test_dirs 改）
规则的数字和文档地图在 scripts/guard/guard.json；规则本身在 scripts/guard/ 下各个文件里，这里只负责跑和报。
"""
from __future__ import annotations

import argparse
import os
import subprocess
import sys
from pathlib import Path
from typing import List, NamedTuple, Optional

ROOT = Path(__file__).resolve().parent.parent
sys.dont_write_bytecode = True  # 不在仓库里留 __pycache__
sys.path.insert(0, str(ROOT / 'scripts' / 'guard'))

import commit_rules  # noqa: E402
import doc_rules  # noqa: E402
import file_lines  # noqa: E402
import github_lock  # noqa: E402
import guard_config  # noqa: E402
import line_width  # noqa: E402
from guard_git import commits_since, list_files  # noqa: E402

# ── 本项目自己的检查命令加在这里 ──
# 每条是（显示的名字, 命令）；命令在项目根目录执行，退出码不是 0 就算没通过。
# higithub 不加：格式、脚本语法、类型、依赖边界、令牌、样式字面量、命名、测试在 npm run check:project 里，npm run check 第一步就跑本文件；
# CI（.github/workflows/ci.yml）把本文件和那几样分成「护栏」「verify」两路跑，这里再加就跑两遍。
PROJECT_CHECKS = [
]

SHOWN = 20          # 每项最多列出多少条问题，免得刷屏
OUTPUT_TAIL = 60    # 命令失败时，保留最后多少行输出（要看得到是哪条测试、为什么）


class Part(NamedTuple):
    label: str              # 报错时点名：哪个提交，或「还没提交的改动」
    scope: dict             # 交给各条规则的口径：{'commit': 提交号} 或 {'base': 'HEAD'}
    exemption: Optional[str]  # 提交说明里的「行数例外：原因」；有就不查行数和行宽


def parts_since(base) -> List[Part]:
    """给了基准时要查的每一段：基准之后的每个提交（各自对比它的上一个提交），加上还没提交的改动（对比 HEAD）。
    合并不压缩，main 上每个提交都是回退点，所以逐个查，和提交前检查查的是同一样东西"""
    if not base:
        return []
    found = [Part(commit_label(sha, message), {'commit': sha}, file_lines.exemption(message))
             for sha, message in commits_since(ROOT, base)]
    return found + [Part('还没提交的改动', {'base': 'HEAD'}, None)]


def commit_label(sha, message):
    """「提交 1a2b3c4「标题前 40 个字」」"""
    subject = (message.strip().splitlines() or [''])[0]
    return f'提交 {sha[:7]}「{subject[:40]}」'


def check_lines(config, parts):
    errors, notes, reported = [], [], set()
    if not parts:
        notes.append(f'没给 --base：只查了行数硬线；「超过 {config.shrink_only_from} 行只许变短」要和基准比，CI 里会查')
    for part in parts:
        if part.exemption:
            notes.append(f'例外放行（提交说明里写明用户已同意，这个提交不查行数和行宽）：{part.label}　{part.exemption}')
            continue
        changes = file_lines.collect_changes(ROOT, config=config, **part.scope)
        for violation in file_lines.find_violations(changes, config):
            errors.append(f'{part.label}：{file_lines.describe_change(violation.change)}　← {violation.reason}')
            reported.add(violation.change.path)
        for change in file_lines.new_files_over_soft_line(changes, config):
            notes.append(f'{part.label}：{file_lines.describe_change(change)}：新文件超过 {config.shrink_only_from} 行，'
                         '先判断它是否只管一件事，不是就拆，并在提交报告里说明理由')
    # 硬线每次查全部文件：只看改动过的，没人碰的老文件超长多少都不会报
    for change in file_lines.files_over_limit(ROOT, config):
        if change.path not in reported:
            errors.append(f'{change.path}：{change.after} 行，超过 {config.line_limit} 行的硬底线（这次没改到的文件也查）')
    if errors:
        errors.append(file_lines.rule_text(config))
    return errors, notes


def check_width(config, parts):
    if not parts:
        return [], ['没给 --base：行宽只查改动的行，没有基准可比，跳过']
    wide = [(part.label, entry) for part in parts if not part.exemption
            for entry in line_width.find_wide_lines(ROOT, config=config, **part.scope)]
    errors = [f'{label}：{line_width.describe_wide_line(entry)}' for label, entry in wide[:SHOWN]]
    if len(wide) > SHOWN:
        errors.append(f'……还有 {len(wide) - SHOWN} 行')
    if errors:
        errors.append(line_width.rule_text(config))
    return errors, []


def check_commit_content(config, parts):
    if not parts:
        return [], ['没给 --base：密钥、调试标记、删留档文件只查改动，没有基准可比，跳过']
    # 例外只管行数和行宽：密钥进了哪个提交，就留在 main 的历史里
    problems = [f'{part.label}：{problem}' for part in parts
                for problem in commit_rules.find_problems(ROOT, config=config, **part.scope)]
    errors = problems[:SHOWN] + ([f'……还有 {len(problems) - SHOWN} 处'] if len(problems) > SHOWN else [])
    return (errors + [commit_rules.rule_text()] if errors else []), []


def check_docs(config, files):
    return doc_rules.unregistered_docs(files, config), []


def check_rule_files():
    paths = list_files(ROOT, include_ignored=True)
    inside = doc_rules.rule_file_problems(paths, lambda path: (ROOT / path).stat().st_size)
    return inside + doc_rules.ancestor_rule_file_problems(str(ROOT), os.path.lexists), []


def check_hooks():
    configs = {path: (ROOT / path).read_text(encoding='utf-8') for path in doc_rules.HOOK_CONFIGS if (ROOT / path).is_file()}
    registry = ROOT / doc_rules.HOOK_REGISTRY

    def read(script):
        path = ROOT / script
        return path.read_text(encoding='utf-8', errors='replace') if path.is_file() else None

    text = registry.read_text(encoding='utf-8') if registry.is_file() else None
    return doc_rules.hook_problems(configs, text, read), []


def check_lock_contract():
    config = github_lock.load_config()
    workflow = ROOT / github_lock.workflow_file(config)
    text = workflow.read_text(encoding='utf-8') if workflow.is_file() else None
    errors = github_lock.contract_problems(config, text)
    return errors, github_lock.contract_notes(config)


def run_command(name, command):
    try:
        result = subprocess.run(command, cwd=str(ROOT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    except OSError as error:
        return [f'{name}：命令没法运行（{error}）'], []
    if result.returncode == 0:
        return [], []
    tail = result.stdout.decode('utf-8', 'replace').strip().splitlines()[-OUTPUT_TAIL:]
    return [f'{name} 没通过（退出码 {result.returncode}）：\n        ' + '\n        '.join(tail)], []


def check_project_commands():
    errors, notes = [], []
    for name, command in PROJECT_CHECKS:
        found, _ = run_command(name, command)
        errors += found
    if not PROJECT_CHECKS:
        notes.append('没有（guard.json 的 test_dirs 下的 unittest 在「自动测试」一项里跑；有别的测试命令再加进 scripts/check.py 的 PROJECT_CHECKS）')
    return errors, notes


def check_tests(config):
    """跑 guard.json 的 test_dirs 下的 unittest（默认 tests）；项目自己的测试另有命令跑的，那里只写套件的 tests/guard"""
    folders = [folder for folder in config.test_dirs if (ROOT / folder).is_dir()]
    if not folders:
        return [], [f'没有 {"、".join(config.test_dirs)} 目录']
    errors, notes = [], []
    for folder in folders:
        command = [sys.executable, '-m', 'unittest', 'discover', '-s', folder, '-t', '.']
        result = subprocess.run(command, cwd=str(ROOT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        lines = result.stdout.decode('utf-8', 'replace').strip().splitlines()
        ran = next((line for line in reversed(lines) if line.startswith('Ran ')), '')
        if result.returncode == 0:
            notes += [f'{folder}：{ran}'] if ran else []
        else:
            errors.append(f'{folder} 下的自动测试没通过：\n        ' + '\n        '.join(lines[-OUTPUT_TAIL:]))
    return errors, notes


def main():
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, 'reconfigure'):
            stream.reconfigure(encoding='utf-8', errors='replace')
    parser = argparse.ArgumentParser(description='一条命令跑全部检查')
    parser.add_argument('--base', default='', help='对比的基准提交（PR 的目标分支）')
    parser.add_argument('--lines-only', action='store_true', help='只查文件行数和行宽（部署、发版前对账用）')
    args = parser.parse_args()
    os.environ.setdefault('PYTHONDONTWRITEBYTECODE', '1')  # 测试和它们起的子进程也不留 __pycache__
    try:
        config = guard_config.load()
        parts = parts_since(file_lines.resolve_base(ROOT, args.base))
        files = list_files(ROOT)
    except Exception as error:  # noqa: BLE001
        print(f'✗ 检查没法开始：{error}')
        sys.exit(1)

    steps = [
        ('文件行数', lambda: check_lines(config, parts)),
        ('行宽', lambda: check_width(config, parts)),
        ('不该提交的内容', lambda: check_commit_content(config, parts)),
        ('文档登记', lambda: check_docs(config, files)),
        ('规则文件', check_rule_files),
        ('会话钩子登记', check_hooks),
        ('锁约定自洽', check_lock_contract),
        ('本项目自己的检查', check_project_commands),
        ('自动测试', lambda: check_tests(config)),
    ]
    if args.lines_only:
        steps = steps[:2]
    failed = False
    for title, step in steps:
        try:
            errors, notes = step()
        except Exception as error:  # noqa: BLE001
            errors, notes = [f'这一项自身出错：{error}'], []
        print(f"{'✗' if errors else '✓'} {title}")
        for note in notes:
            print(f'    提醒：{note}')
        for error in errors[:SHOWN + 2]:
            print(f'    {error}')
        failed = failed or bool(errors)
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
