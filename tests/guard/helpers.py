"""护栏测试共用的零件：临时 git 仓库、把护栏脚本复制进去、运行钩子、假的 gh。

临时仓库都建在系统临时目录，用完删掉；git 不读本机的全局配置（GIT_CONFIG_GLOBAL 指向空文件），
免得测试结果随跑测试那台机器的个人设置变化；全程不联网，不碰真实的 GitHub。
"""
from __future__ import annotations

import copy
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

KIT_ROOT = Path(__file__).resolve().parents[2]
GUARD = 'scripts/guard'
# 复制进临时仓库的护栏文件（目录整个复制，保留可执行权限）
KIT_PATHS = ['scripts/guard', 'scripts/github', '.githooks', '.claude', '.codex', '.github/workflows', 'docs/agents/.gitignore']
REMINDER = '钩子登记册.md 本钩子名下追加一行'
TRIGGER_LOG = 'docs/agents/钩子触发日志.log'

ENV = dict(
    os.environ,
    GIT_CONFIG_NOSYSTEM='1',
    GIT_CONFIG_GLOBAL=os.devnull,
    GIT_TERMINAL_PROMPT='0',
    PYTHONDONTWRITEBYTECODE='1',
)


def make_temp_dir(prefix: str) -> str:
    # macOS 的临时目录是 /var → /private/var 的链接；取真实路径，钩子比路径时才对得上。
    # 文件夹名以 .noindex 结尾，Spotlight 就不去索引：测试建的上百个临时仓库会让它抢走磁盘和 CPU，别的测试跟着变慢
    return os.path.realpath(tempfile.mkdtemp(prefix=prefix, suffix='.noindex'))


# 测试用的固定配置。项目会按自己的语言调 guard.json（去掉 .py、清空界面扩展名、改文档地图），
# 也会把约定文件填成自己的仓库；测试一律用这里的值，项目怎么调都不会让套件测试变红。
FIXED_GUARD_VALUES = {
    'source_extensions': ['.py', '.js', '.css', '.html', '.swift'],
    'ui_extensions': ['.html', '.css', '.swift'],
    'skip_paths': [],
    'doc_extensions': ['.md', '.txt', '.rst', '.pdf', '.docx'],
    'doc_map': ['README\\.md', 'AGENTS\\.md', 'CONTEXT\\.md', 'DESIGN\\.md', 'todolist\\.md', 'docs/adr/.+\\.md', 'docs/agents/.+',
                'docs/规格与工单/.+\\.md', 'docs/验收/.+', 'docs/事故档案\\.md', 'docs/安全清单\\.md', '\\.github/.+\\.md'],
    'not_doc_paths': ['(.*/)?requirements[^/]*\\.txt', '(.*/)?constraints[^/]*\\.txt', '(.*/)?CMakeLists\\.txt', '(.*/)?robots\\.txt'],
    'line_limit': 900,
    'shrink_only_from': 500,
    'line_width': 160,
    'exchange_dir': '项目测试文件',
    'keep_paths': ['docs/adr/', 'docs/规格与工单/'],
}


def fixed_guard_raw() -> dict:
    return {key: {'说明': '测试用的固定值', '值': list(value) if isinstance(value, list) else value}
            for key, value in FIXED_GUARD_VALUES.items()}


def fixed_guard_config():
    import guard_config  # scripts/guard 已由 tests/guard/__init__.py 放进模块搜索路径
    return guard_config.from_dict(fixed_guard_raw())


def copy_kit(target: str) -> None:
    """把护栏复制进临时仓库，配置换成测试用的固定值，约定文件放回占位（要填的测试自己调 fill_protection_config）"""
    for rel in KIT_PATHS:
        src = KIT_ROOT / rel
        dst = Path(target) / rel
        if src.is_dir():
            shutil.copytree(str(src), str(dst), ignore=shutil.ignore_patterns('__pycache__', '*.pyc'), dirs_exist_ok=True)
        elif src.is_file():
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(str(src), str(dst))
    guard_json = Path(target) / GUARD / 'guard.json'
    guard_json.write_text(json.dumps(fixed_guard_raw(), ensure_ascii=False, indent=2), encoding='utf-8')
    fill_protection_config(target, repo='OWNER/REPO', private='初始化时按实际填',
                           lockMain=True, lockMainNote='', localOnlyNote='')


def run(args, cwd, input_text=None, env_extra=None):
    """运行命令，输出按 UTF-8 解码；返回 CompletedProcess（stdout、stderr 是字符串）"""
    env = dict(ENV, **(env_extra or {}))
    result = subprocess.run(args, cwd=str(cwd), input=(input_text or '').encode('utf-8'), stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, env=env)
    result.stdout = result.stdout.decode('utf-8', 'replace')
    result.stderr = result.stderr.decode('utf-8', 'replace')
    return result


class TempRepo:
    """一个临时 git 仓库：分支叫 main，带一份护栏脚本，起点提交里放 files（路径 → 行数）"""

    def __init__(self, path, files=None, kit=True, commit=True):
        self.dir = str(path)
        os.makedirs(self.dir, exist_ok=True)
        self.git('init', '-q')
        self.git('symbolic-ref', 'HEAD', 'refs/heads/main')
        self.git('config', 'user.name', '测试')
        self.git('config', 'user.email', 'test@example.com')
        self.git('config', 'commit.gpgsign', 'false')
        if kit:
            copy_kit(self.dir)
        for rel, count in (files or {}).items():
            self.write(rel, count)
        if commit:
            self.git('add', '-A')
            self.git('commit', '-q', '-m', '起点')

    def run(self, args, input_text=None, env_extra=None, cwd=None):
        return run(args, cwd or self.dir, input_text, env_extra)

    def git(self, *args, cwd=None):
        result = self.run(['git', *args], cwd=cwd)
        if result.returncode != 0:
            raise AssertionError(f'git {" ".join(args)} 失败：{result.stderr}')
        return result.stdout

    def free_git(self, *args):
        """搭场景用：绕开仓库里的 git 钩子执行"""
        return self.git('-c', 'core.hooksPath=/dev/null', *args)

    def write(self, rel, count, prefix=None):
        """写一个 count 行的文件；内容带上文件名，不同文件内容不同，git 才不会把「删一个、加一个」误认成改名"""
        head = prefix or f'# {rel}'
        self.put(rel, [f'{head} 第 {i + 1} 行' for i in range(count)])

    def put(self, rel, lines):
        path = Path(self.dir) / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(''.join(f'{line}\n' for line in lines), encoding='utf-8')

    def remove(self, rel):
        path = Path(self.dir) / rel
        if path.exists():
            path.unlink()

    def read_log(self):
        path = Path(self.dir) / TRIGGER_LOG
        return path.read_text(encoding='utf-8') if path.exists() else ''


def run_hook(repo_dir, script, payload, cwd=None, env_extra=None):
    """像 Claude Code / Codex 那样运行会话钩子：JSON 从标准输入进去"""
    data = dict(payload)
    data.setdefault('cwd', cwd or repo_dir)
    return run([sys.executable, os.path.join(repo_dir, GUARD, script)], cwd or repo_dir, json.dumps(data), env_extra)


def bash(command):
    return {'tool_name': 'Bash', 'tool_input': {'command': command}}


def make_bare_remote(path):
    os.makedirs(path, exist_ok=True)
    result = run(['git', 'init', '-q', '--bare'], path)
    if result.returncode != 0:
        raise AssertionError(result.stderr)
    return path


def bin_without_gh(directory):
    """一个只有 git 的 PATH 目录：用来模拟「这台机器上没装 gh」"""
    os.makedirs(directory, exist_ok=True)
    os.symlink(shutil.which('git'), os.path.join(directory, 'git'))
    return directory


# ───────────── GitHub 的返回样本和假的 gh ─────────────

REPO_FIXTURE = {
    'full_name': 'acme/demo',
    'private': True,
    'archived': False,
    'allow_merge_commit': True,
    'allow_squash_merge': False,
    'allow_rebase_merge': False,
    'delete_branch_on_merge': True,
}
PROTECTION_FIXTURE = {
    'required_pull_request_reviews': {
        'dismiss_stale_reviews': False, 'require_code_owner_reviews': False,
        'require_last_push_approval': False, 'required_approving_review_count': 0,
    },
    'required_status_checks': {
        'url': 'https://api.github.com/repos/acme/demo/branches/main/protection/required_status_checks',
        'strict': True, 'contexts': ['check'], 'checks': [{'context': 'check', 'app_id': 15368}],
    },
    'required_signatures': {'enabled': False},
    'enforce_admins': {'enabled': True},
    'required_linear_history': {'enabled': False},
    'allow_force_pushes': {'enabled': False},
    'allow_deletions': {'enabled': False},
    'block_creations': {'enabled': False},
    'required_conversation_resolution': {'enabled': False},
    'lock_branch': {'enabled': False},
    'allow_fork_syncing': {'enabled': False},
}
NOT_PROTECTED = {'error': 'gh: Branch not protected (HTTP 404)', 'code': 1}
NO_AUTH = {'error': 'gh: To get started with GitHub CLI, please run:  gh auth login', 'code': 4}
SCENARIOS = {
    'ok': {'repo': {'body': REPO_FIXTURE}, 'protection': {'body': PROTECTION_FIXTURE}},
    'unprotected': {'repo': {'body': REPO_FIXTURE}, 'protection': NOT_PROTECTED},
    'weakened': {'repo': {'body': REPO_FIXTURE}, 'protection': {'body': dict(PROTECTION_FIXTURE, enforce_admins={'enabled': False})}},
    'gone': {'repo': {'error': 'gh: Not Found (HTTP 404)', 'code': 1}, 'protection': {'error': 'gh: Not Found (HTTP 404)', 'code': 1}},
    'noauth': {'repo': NO_AUTH, 'protection': NO_AUTH},
    'nobranch': {'repo': {'body': REPO_FIXTURE}, 'protection': {'error': 'gh: Branch not found (HTTP 404)', 'code': 1}},
    'upgrade': {'repo': {'body': REPO_FIXTURE}, 'protection': {
        'error': 'gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)', 'code': 1}},
}

_FAKE_GH = '''#!{python}
import json, os, sys
with open({calls!r}, 'a', encoding='utf-8') as handle:
    handle.write(json.dumps(sys.argv[1:]) + '\\n')
with open({fixtures!r}, encoding='utf-8') as handle:
    scenario = json.load(handle)[os.environ.get('FAKE_GH_SCENARIO', 'ok')]
path = sys.argv[2] if len(sys.argv) > 2 else ''
entry = scenario['protection'] if path.endswith('/protection') else scenario['repo']
if 'error' in entry:
    sys.stderr.write(entry['error'] + '\\n')
    sys.exit(entry['code'])
sys.stdout.write(json.dumps(entry['body']))
'''


def make_fake_gh(directory):
    """在 directory 里放一个假的 gh：按环境变量 FAKE_GH_SCENARIO 吐 GitHub 的返回值，并记下每次被怎么调用。
    返回读取调用记录的函数。"""
    os.makedirs(directory, exist_ok=True)
    calls = os.path.join(directory, 'calls.log')
    fixtures = os.path.join(directory, 'fixtures.json')
    with open(fixtures, 'w', encoding='utf-8') as handle:
        json.dump(SCENARIOS, handle)
    open(calls, 'w').close()
    script = os.path.join(directory, 'gh')
    with open(script, 'w', encoding='utf-8') as handle:
        handle.write(_FAKE_GH.format(python=sys.executable, calls=calls, fixtures=fixtures))
    os.chmod(script, 0o755)

    def read_calls():
        with open(calls, encoding='utf-8') as handle:
            return [json.loads(line) for line in handle if line.strip()]
    return read_calls


# 套件测试用的固定锁约定，和上面假的 GitHub 回答对上。项目把必过检查叫什么、另指了检查流程、锁得更严，
# 都不该让套件测试报红；只有 test_github_lock 的底线测试读项目自己的约定文件，专门防项目悄悄放松锁。
FIXED_PROTECTION = {
    'required_status_checks': {'strict': True, 'checks': [{'context': 'check', 'app_id': 15368}]},
    'enforce_admins': True,
    'required_pull_request_reviews': {
        'dismiss_stale_reviews': False, 'require_code_owner_reviews': False, 'required_approving_review_count': 0,
    },
    'restrictions': None, 'required_linear_history': False, 'allow_force_pushes': False, 'allow_deletions': False,
    'block_creations': False, 'required_conversation_resolution': False, 'lock_branch': False, 'allow_fork_syncing': False,
}
FIXED_SETTINGS = {'allow_merge_commit': True, 'allow_squash_merge': False, 'allow_rebase_merge': False, 'delete_branch_on_merge': True}


def fixed_contract(config, repo='acme/demo', private=True):
    """把一份约定换成套件测试用的固定值：保护、仓库设置、检查流程都不随项目"""
    config = copy.deepcopy(config)
    config['repo'] = repo
    config['protection'] = copy.deepcopy(FIXED_PROTECTION)
    config['repoSettings'] = dict(FIXED_SETTINGS, private=private)
    config.pop('workflow', None)
    return config


def fill_protection_config(repo_dir, repo='acme/demo', private=True, **top_level):
    """把临时仓库里那份约定文件的占位填上（初始化时会做的事）；top_level 是要一并改的顶层字段，比如 lockMain"""
    path = Path(repo_dir) / 'scripts' / 'github' / 'main-protection.json'
    config = fixed_contract(json.loads(path.read_text(encoding='utf-8')), repo, private)
    config.update(top_level)
    path.write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding='utf-8')
    return config
