"""不该提交的内容（scripts/guard/commit_rules.py）：密钥、调试标记、删留档文件。

防的问题：密钥进了 git 历史（删文件也还在，只能作废重发）；修 bug 加的调试输出没删干净；
完工的工单、架构决策被删掉，以后查不到当时为什么这么做。同时不能误拦：测试里写明「不是密钥」的假值、
文档里提到调试标记、工单完工改名、没动过的旧内容。暂存（提交前）和对比基准（CI）两种口径都查。
"""
import os
import shutil
import unittest

from commit_rules import DEBUG_MARKER, NOT_SECRET, find_problems

from .helpers import TempRepo, fixed_guard_config, make_temp_dir

CONFIG = fixed_guard_config()
# 假令牌拆开拼：这个测试文件自己被提交时，不能被护栏拦下
FAKE_TOKEN = 'gh' + 'p_' + 'a1B2' * 9
FAKE_KEY = 'sk-' + 'proj-' + 'x' * 24
TICKET = 'docs/规格与工单/工单-001｜导出.md'


class CommitRulesTest(unittest.TestCase):
    def setUp(self):
        self.temp = make_temp_dir('guard-commit-rules-')
        self.repo = TempRepo(os.path.join(self.temp, 'repo'),
                             files={'src/a.py': 3, 'README.md': 2, 'docs/adr/0001-存储.md': 2, TICKET: 2})
        self.start = self.repo.git('rev-parse', 'HEAD').strip()

    def tearDown(self):
        shutil.rmtree(self.temp, ignore_errors=True)

    def staged(self):
        self.repo.git('add', '-A')
        return find_problems(self.repo.dir, staged=True, config=CONFIG)

    def test_secrets_are_found_in_any_file(self):
        self.repo.put('src/b.py', [f'TOKEN = "{FAKE_TOKEN}"'])
        self.repo.put('config/app.json', [f'{{"key": "{FAKE_KEY}"}}'])
        self.repo.put('notes.md', ['-----BEGIN OPENSSH PRIVATE KEY-----'])  # 不是密钥：私钥开头的假样子，写进 notes.md 的那行不带这句
        problems = '\n'.join(self.staged())
        self.assertIn('src/b.py 第 1 行像是GitHub 令牌', problems)
        self.assertIn('config/app.json 第 1 行像是API 密钥', problems, '不只查源码：配置和文档里的密钥一样会泄露')
        self.assertIn('notes.md 第 1 行像是私钥', problems)

    def test_marked_fake_values_and_untouched_lines_pass(self):
        self.repo.put('tests/test_x.py', [f'TOKEN = "{FAKE_TOKEN}"  # {NOT_SECRET}，测试用的假值'])
        self.assertEqual(self.staged(), [], '同一行写明不是密钥的放过')
        self.repo.free_git('commit', '-q', '-m', '假值')
        self.repo.put('src/a.py', ['# 改了别的'])
        self.assertEqual(self.staged(), [], '只查这次加进来的行')

    def test_debug_marker_only_in_source(self):
        self.repo.put('src/a.py', ['x = 1', f'print("[{DEBUG_MARKER}] x =", x)'])
        self.repo.put('README.md', [f'修 bug 时调试输出带「{DEBUG_MARKER}」'])
        self.assertEqual(self.staged(), [f'src/a.py 第 2 行带着「{DEBUG_MARKER}」'], '文档里提到标记不算')

    def test_kept_files_may_change_and_rename_but_not_disappear(self):
        self.repo.put('docs/adr/0001-存储.md', ['# 存储', '被 0002 取代'])
        self.repo.free_git('mv', TICKET, TICKET.replace('.md', '｜已完成.md'))
        self.assertEqual(self.staged(), [], '改内容、完工改名都可以')
        self.repo.free_git('commit', '-q', '-m', '标已完成')
        self.repo.remove('docs/adr/0001-存储.md')
        self.assertEqual(self.staged(), ['docs/adr/0001-存储.md：删掉了留档文件'])

    def test_against_base_like_ci(self):
        self.repo.free_git('switch', '-q', '-c', 'feat/x')
        self.repo.put('src/b.py', [f'print("[{DEBUG_MARKER}]")'])
        self.repo.remove(TICKET)
        self.repo.free_git('add', '-A')
        self.repo.free_git('commit', '-q', '-m', '改')
        problems = find_problems(self.repo.dir, base=self.start, config=CONFIG)
        self.assertEqual(sorted(problems), sorted([f'src/b.py 第 1 行带着「{DEBUG_MARKER}」', f'{TICKET}：删掉了留档文件']))

    def test_git_pre_commit_refuses_and_explains(self):
        self.repo.git('config', 'core.hooksPath', '.githooks')
        self.repo.free_git('switch', '-q', '-c', 'feat/y')
        self.repo.put('src/b.py', [f'TOKEN = "{FAKE_TOKEN}"'])
        self.repo.git('add', '-A')
        result = self.repo.run(['git', 'commit', '-q', '-m', '带密钥'])
        self.assertNotEqual(result.returncode, 0, '提交前检查要拦下')
        self.assertIn('像是GitHub 令牌', result.stderr)
        self.assertIn('作废重发', result.stderr, '拦下时说清规矩和怎么办')


if __name__ == '__main__':
    unittest.main()
