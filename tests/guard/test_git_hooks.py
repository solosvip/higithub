"""git 自己的钩子那一层（.githooks/ → scripts/guard/git_hook.py）：在临时仓库里真的提交、合并、推送。

会话钩子只在会话钩子生效的窗口里管用；git 的钩子不挑工具、不挑窗口——手动提交、任何 AI 都要经过它。
防的问题：main 上新建提交（含 --no-verify、--amend、合并提交）、向 main 推送（各种写法含删除）、
提交超行数或超行宽的源码；同时不能误拦：新仓库的第一次提交和第一次推送、分支上的工作、快进同步、
用户同意的 --no-verify 行数例外、worktree 里的正常提交。远端是本机的空仓库，不联网。
"""
import json
import os
import shutil
import unittest

from .helpers import REMINDER, TempRepo, make_bare_remote, make_temp_dir


class GitHooksTest(unittest.TestCase):
    def setUp(self):
        self.temp = make_temp_dir('guard-git-hooks-')
        self.remote = make_bare_remote(os.path.join(self.temp, 'remote.git'))
        self.repo = TempRepo(os.path.join(self.temp, 'repo'), files={'README.md': 3, 'src/a.py': 600}, commit=False)
        self.repo.git('config', 'core.hooksPath', '.githooks')
        self.repo.git('remote', 'add', 'origin', self.remote)

    def tearDown(self):
        shutil.rmtree(self.temp, ignore_errors=True)

    def git(self, *args, cwd=None):
        return self.repo.run(['git', *args], cwd=cwd)

    def start(self):
        """新仓库的第一次提交和第一次推送：都在 main 上，都要放行"""
        self.repo.git('add', '-A')
        first = self.git('commit', '-q', '-m', '起点')
        self.assertEqual(first.returncode, 0, f'仓库还没有任何提交时，第一次提交应当放行：{first.stderr}')
        push = self.git('push', '-q', 'origin', 'main')
        self.assertEqual(push.returncode, 0, f'远端还没有 main 时，第一次推送应当放行：{push.stderr}')

    def assertRefused(self, result, must_have, case):
        self.assertNotEqual(result.returncode, 0, f'{case}：应当被拦下')
        output = result.stdout + result.stderr
        self.assertIn(must_have, output, case)

    def test_first_commit_and_first_push_are_allowed(self):
        self.start()
        self.assertTrue(self.repo.git('ls-remote', 'origin', 'refs/heads/main').strip(), '第一次推送真的到了远端')

    def test_new_commits_on_main_are_refused(self):
        self.start()
        self.repo.write('README.md', 4)
        self.repo.git('add', 'README.md')
        for args in [['commit', '-q', '-m', '改 README'], ['commit', '-q', '--no-verify', '-m', '绕过检查'],
                     ['commit', '-q', '--amend', '--no-edit']]:
            with self.subTest(args=args):
                result = self.git(*args)
                self.assertRefused(result, '主线守卫', '在 main 上提交')
                self.assertIn('git switch -c', result.stderr, '拦下时要告诉怎么做：先开分支')
                self.assertIn(REMINDER, result.stderr)
        self.assertEqual(self.repo.git('rev-list', '--count', 'HEAD').strip(), '1', '被拦下的提交一个都不该进 main')

    def test_branch_work_and_no_verify_exception(self):
        self.start()
        self.repo.git('switch', '-q', '-c', 'feat/a')
        self.repo.write('README.md', 5)
        self.repo.git('add', 'README.md')
        normal = self.git('commit', '-q', '-m', '在分支上提交')
        self.assertEqual(normal.returncode, 0, f'分支上正常提交应当通过：{normal.stderr}')
        self.repo.write('src/a.py', 640)
        self.repo.git('add', 'src/a.py')
        self.assertRefused(self.git('commit', '-q', '-m', '大文件变长'), 'src/a.py', '超过 500 行的文件变长')
        exempt = self.git('commit', '-q', '--no-verify', '-m', '变长\n\n行数例外：原因（用户已同意）')
        self.assertEqual(exempt.returncode, 0, f'分支上 --no-verify 的行数例外应当通过：{exempt.stderr}')

    def test_pre_commit_blocks_long_files_and_wide_lines(self):
        self.start()
        self.repo.git('switch', '-q', '-c', 'feat/b')
        self.repo.write('src/new.py', 901)
        self.repo.git('add', 'src/new.py')
        self.assertRefused(self.git('commit', '-q', '-m', '新文件超过 900 行'), 'src/new.py', '新文件超过 900 行')
        self.repo.git('reset', '-q', '--hard')
        self.repo.put('src/wide.py', ['x = "' + 'word ' * 40 + '"'])
        self.repo.git('add', 'src/wide.py')
        self.assertRefused(self.git('commit', '-q', '-m', '压成一行'), 'src/wide.py 第 1 行', '超过 160 个字符的行')
        self.repo.put('src/wide.py', ['x = "短"'])
        self.repo.git('add', 'src/wide.py')
        ok = self.git('commit', '-q', '-m', '正常')
        self.assertEqual(ok.returncode, 0, ok.stderr)

    def test_project_checks_run_after_the_kit_ones(self):
        self.start()
        self.repo.git('switch', '-q', '-c', 'feat/p')
        guard_json = os.path.join(self.repo.dir, 'scripts', 'guard', 'guard.json')

        def project_check(*command):
            with open(guard_json, encoding='utf-8') as file:
                raw = json.load(file)
            raw['pre_commit_commands'] = {'说明': '测试用', '值': [list(command)]}
            with open(guard_json, 'w', encoding='utf-8') as file:
                json.dump(raw, file, ensure_ascii=False)

        project_check('python3', '-c', 'import sys; print("本项目的检查没过"); sys.exit(3)')
        self.repo.write('README.md', 6)
        self.repo.git('add', 'README.md')
        self.assertRefused(self.git('commit', '-q', '-m', '项目检查拦下'), '本项目的检查没过', '本项目自己的提交前检查没过')
        project_check('python3', '-c', 'pass')
        ok = self.git('commit', '-q', '-m', '项目检查通过')
        self.assertEqual(ok.returncode, 0, ok.stderr)

    def test_merges_on_main(self):
        self.start()
        self.repo.git('switch', '-q', '-c', 'feat/a')
        self.repo.write('b.txt', 2)
        self.repo.git('add', 'b.txt')
        self.assertEqual(self.git('commit', '-q', '-m', 'b').returncode, 0)
        self.repo.git('switch', '-q', 'main')
        fast_forward = self.git('merge', '--ff-only', 'feat/a')
        self.assertEqual(fast_forward.returncode, 0, f'快进合并不产生新提交，同步 main 靠它：{fast_forward.stderr}')
        self.repo.git('switch', '-q', '-c', 'feat/c')
        self.repo.write('c.txt', 2)
        self.repo.git('add', 'c.txt')
        self.assertEqual(self.git('commit', '-q', '-m', 'c').returncode, 0)
        self.repo.git('switch', '-q', 'main')
        self.repo.write('d.txt', 2)
        self.repo.git('add', 'd.txt')
        self.repo.free_git('commit', '-q', '-m', 'main 自己走了一步')
        merged = self.git('merge', '--no-ff', '-m', '合并 c', 'feat/c')
        self.assertRefused(merged, '主线守卫', '在 main 上合出一个合并提交')
        self.git('merge', '--abort')

    def test_pushes_to_main_are_refused(self):
        self.start()
        self.repo.git('switch', '-q', '-c', 'feat/a')
        self.repo.write('README.md', 6)
        self.repo.git('add', 'README.md')
        self.assertEqual(self.git('commit', '-q', '-m', 'a').returncode, 0)
        self.repo.git('tag', 'v0.0.1')
        for args in [['push', '-q', 'origin', 'feat/a'], ['push', '-q', 'origin', 'v0.0.1']]:
            with self.subTest(args=args):
                result = self.git(*args)
                self.assertEqual(result.returncode, 0, f'推自己的分支和标签应当通过：{result.stderr}')
        remote_main = self.repo.git('ls-remote', 'origin', 'refs/heads/main')
        self.repo.free_git('switch', '-q', 'main')
        self.repo.free_git('merge', '-q', '--ff-only', 'feat/a')
        self.repo.free_git('switch', '-q', 'feat/a')
        for args in [['push', 'origin', 'main'], ['push', 'origin', 'HEAD:main'], ['push', 'origin', 'feat/a:refs/heads/main'],
                     ['push', '--force', 'origin', 'HEAD:main'], ['push', 'origin', ':main'], ['push', '--delete', 'origin', 'main']]:
            with self.subTest(args=args):
                result = self.git(*args)
                self.assertRefused(result, 'gh pr create', f'git {" ".join(args)}')
                self.assertIn('主线守卫', result.stderr)
        self.assertEqual(self.repo.git('ls-remote', 'origin', 'refs/heads/main'), remote_main, '远端的 main 一点都没被动到（包括删除）')

    def test_worktree_hooks_work(self):
        self.start()
        worktree = os.path.join(self.temp, 'wt')
        self.repo.git('worktree', 'add', '-q', '-b', 'feat/wt', worktree)
        commit = self.git('commit', '-q', '--allow-empty', '-m', 'worktree 里提交', cwd=worktree)
        self.assertEqual(commit.returncode, 0, f'worktree 的分支上提交应当通过：{commit.stderr}')
        push = self.git('push', 'origin', 'HEAD:main', cwd=worktree)
        self.assertRefused(push, '主线守卫', 'worktree 里向 main 推送（也证明钩子在 worktree 里跑起来了）')

    def test_trigger_log(self):
        self.start()
        self.git('commit', '-q', '--allow-empty', '-m', 'x')
        self.repo.free_git('commit', '-q', '--allow-empty', '-m', '搭场景：让本地 main 比远端多一个提交')
        self.git('push', 'origin', 'main')
        lines = self.repo.read_log().strip().split('\n')
        self.assertEqual(len(lines), 2, self.repo.read_log())
        self.assertIn('｜主线守卫(git)｜在main上提交｜', lines[0])
        self.assertIn('｜主线守卫(git)｜推送main｜', lines[1])


if __name__ == '__main__':
    unittest.main()
