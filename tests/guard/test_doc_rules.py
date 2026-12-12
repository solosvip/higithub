"""文档登记、规则文件检查，以及护栏的接线（配置文件写得对、git 钩子可执行）。

防的问题：随手另起长期文档、项目里混进 CLAUDE.md 让 AGENTS.md 失效、AGENTS.md 写超 32KB 被 Codex 截掉；
guard.json 少了一项或少了说明、git 钩子没有可执行权限（git 会悄悄跳过它）。
"""
import json
import os
import unittest

import guard_config
from doc_rules import (AGENTS_LIMIT, HOOK_CONFIGS, HOOK_REGISTRY, ancestor_rule_file_problems, hook_problems, hook_scripts,
                       rule_file_problems, unregistered_docs)
from .helpers import KIT_ROOT, fixed_guard_config

CONFIG = fixed_guard_config()



def hook_config(*commands):
    return json.dumps({'hooks': {'PreToolUse': [{'matcher': 'Bash', 'hooks': [{'type': 'command', 'command': c} for c in commands]}]}})


class HookRegistryTest(unittest.TestCase):
    """会话钩子登记（E 段）。防的问题：项目新加的钩子没登记、不记触发日志，复盘时判不了去留；配置写坏了钩子全不生效"""

    def test_kit_hooks_are_all_registered(self):
        configs = {path: (KIT_ROOT / path).read_text(encoding='utf-8') for path in HOOK_CONFIGS}
        registry = (KIT_ROOT / HOOK_REGISTRY).read_text(encoding='utf-8')

        def read(script):
            path = KIT_ROOT / script
            return path.read_text(encoding='utf-8') if path.is_file() else None
        self.assertEqual(hook_problems(configs, registry, read), [])

    def test_scripts_in_project_are_found_with_any_root_variable(self):
        text = hook_config('python3 -B "$CLAUDE_PROJECT_DIR/scripts/guard/a.py"', 'r=$(git rev-parse --show-toplevel); node "$r/tools/b.mjs"',
                           'bash ./scripts/c.sh', 'python3 "$HOME/.claude/d.py"', 'python3 /opt/e.py')
        self.assertEqual(hook_scripts(text), ['scripts/guard/a.py', 'tools/b.mjs', 'scripts/c.sh'], '项目外的脚本不算')

    def test_each_problem_is_reported(self):
        configs = {'.claude/settings.json': hook_config('python3 scripts/guard/new.py', 'node tools/log.mjs', 'node tools/quiet.mjs',
                                                        'python3 scripts/gone.py')}
        bodies = {'scripts/guard/new.py': 'print("拦下")',
                  'tools/log.mjs': 'append("docs/agents/钩子触发日志.log"); say("…在 docs/agents/钩子登记册.md 本钩子名下追加一行…")',
                  'tools/quiet.mjs': 'say("拦下")'}
        registry = '## 新钩子\n接 `scripts/guard/new.py`\n## 日志\n`tools/log.mjs`\n## 安静\n`tools/quiet.mjs`'
        problems = '\n'.join(hook_problems(configs, registry, bodies.get))
        self.assertIn('scripts/guard/new.py：没经 scripts/guard/hook_runtime.py 写', problems)
        self.assertIn('tools/quiet.mjs：要向 docs/agents/钩子触发日志.log 追加触发记录', problems)
        self.assertNotIn('tools/log.mjs', problems, '自己记日志、带登记句的非 Python 钩子放行')
        self.assertIn('scripts/gone.py：会话钩子没在', problems)
        self.assertIn('scripts/gone.py：会话钩子配置里接了它，文件却不存在', problems)

    def test_broken_config_is_red(self):
        problems = hook_problems({'.codex/hooks.json': '{"hooks": '}, '', lambda _: None)
        self.assertEqual(len(problems), 1)
        self.assertIn('不是合法的 JSON', problems[0])


class DocMapTest(unittest.TestCase):
    def test_registered_documents_pass(self):
        paths = [
            'README.md', 'AGENTS.md', 'CONTEXT.md', 'DESIGN.md', 'todolist.md', 'docs/adr/0001-选型.md',
            'docs/agents/钩子登记册.md', 'docs/agents/钩子触发日志.log', 'docs/规格与工单/001-登录.md', 'docs/验收/2026-12-01.pdf',
            'docs/事故档案.md', 'docs/安全清单.md', '.github/pull_request_template.md',
        ]
        self.assertEqual(unregistered_docs(paths, CONFIG), [])

    def test_unregistered_documents_are_red(self):
        for path in ['notes.md', 'server/README.md', 'docs/草稿.md', 'docs/adr/0001.txt', '说明.docx', 'docs/计划.pdf']:
            with self.subTest(path=path):
                problems = unregistered_docs([path], CONFIG)
                self.assertEqual(len(problems), 1)
                self.assertIn('先向用户说明为什么放不下', problems[0])
                self.assertIn('H 段「文档地图补充」', problems[0])
                self.assertIn('scripts/guard/guard.json', problems[0])

    def test_things_that_are_not_documents(self):
        paths = ['requirements.txt', 'server/requirements-dev.txt', 'CMakeLists.txt', 'web/robots.txt', 'src/a.py',
                 'node_modules/pkg/README.md', '项目测试文件/工单-1/记录.md', 'LICENSE']
        self.assertEqual(unregistered_docs(paths, CONFIG), [])


class RuleFilesTest(unittest.TestCase):
    def test_claude_files_are_red(self):
        for path in ['CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md', 'web/CLAUDE.md', 'claude.md']:
            with self.subTest(path=path):
                problems = rule_file_problems([path], lambda _: 0)
                self.assertEqual(len(problems), 1)
                self.assertIn('AGENTS.md', problems[0])

    def test_agents_md_total_size(self):
        sizes = {'AGENTS.md': AGENTS_LIMIT - 100, 'web/AGENTS.md': 100}
        self.assertEqual(rule_file_problems(list(sizes), sizes.get), [], '正好 32KB 不算超')
        sizes['web/AGENTS.md'] = 101
        problems = rule_file_problems(list(sizes), sizes.get)
        self.assertEqual(len(problems), 1)
        self.assertIn('32KB', problems[0])
        self.assertIn('web/AGENTS.md', problems[0])

    def test_parent_folders_are_checked_too(self):
        """项目外的上级目录里有 CLAUDE.md 一类文件，Claude Code 一样不读 AGENTS.md；仓库里的清单看不到它们"""
        there = {'/work/CLAUDE.md', '/work/.claude/CLAUDE.md', '/work/team/app/CLAUDE.md', '/CLAUDE.local.md'}
        problems = ancestor_rule_file_problems('/work/team/app', there.__contains__)
        self.assertEqual(len(problems), 3, '项目根自己的归仓库清单那一项查，这里只查上级，一直查到最上一层')
        self.assertTrue(all('先问用户' in problem for problem in problems), '项目外的文件不归 AI 删')
        self.assertEqual(ancestor_rule_file_problems('/work/team/app', lambda _: False), [])


class KitWiringTest(unittest.TestCase):
    def test_every_config_item_has_a_plain_explanation(self):
        raw = guard_config.default_raw()
        for key, item in raw.items():
            if key == '说明':
                continue
            with self.subTest(key=key):
                self.assertIn('说明', item, '每一项都要写清是什么，给不写代码的维护者看')
                self.assertIn('值', item)
        self.assertEqual(CONFIG.line_limit, 900)
        self.assertEqual(CONFIG.shrink_only_from, 500)
        self.assertEqual(CONFIG.line_width, 160)

    def test_git_hooks_are_executable(self):
        for name in ['pre-commit', 'prepare-commit-msg', 'pre-push']:
            with self.subTest(hook=name):
                path = KIT_ROOT / '.githooks' / name
                self.assertTrue(os.stat(path).st_mode & 0o100, f'.githooks/{name} 必须可执行，否则 git 会悄悄跳过它')
                self.assertIn('scripts/guard/git_hook.py', path.read_text(encoding='utf-8'))

    def test_trigger_log_stays_out_of_git(self):
        ignore = (KIT_ROOT / 'docs' / 'agents' / '.gitignore').read_text(encoding='utf-8')
        self.assertIn('钩子触发日志.log', ignore.split('\n'), '触发日志每次拦下都会变，不能进 git')

    def test_session_hooks_are_wired(self):
        claude = json.loads((KIT_ROOT / '.claude' / 'settings.json').read_text(encoding='utf-8'))
        codex = json.loads((KIT_ROOT / '.codex' / 'hooks.json').read_text(encoding='utf-8'))
        for name, config in [('Claude Code', claude), ('Codex', codex)]:
            commands = [hook['command'] for entry in config['hooks']['PreToolUse'] if entry.get('matcher') == 'Bash'
                        for hook in entry['hooks'] if hook.get('type') == 'command']
            for script in ['scripts/guard/hook_commit_review.py', 'scripts/guard/hook_main_guard.py']:
                with self.subTest(tool=name, script=script):
                    self.assertTrue(any(script in command for command in commands))
        self.assertTrue(all('$CLAUDE_PROJECT_DIR' in hook['command'] for entry in claude['hooks']['PreToolUse'] for hook in entry['hooks']))
        self.assertNotIn('SessionStart', codex['hooks'], 'Codex 只接 PreToolUse')


if __name__ == '__main__':
    unittest.main()
