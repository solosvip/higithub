"""会话开始体检：不管碰上什么情况都退出 0、不挡开会话，并且把情况说清楚。

防的问题：体检脚本一出错就让会话开不起来；新克隆的仓库没启用 git 钩子（.githooks 不随仓库自动生效）；
钩子文件丢了可执行权限，git 悄悄跳过；擅自改掉别的工具（如 husky）设的钩子目录；
没装 gh、没有远端、约定没填时报错吓人——这些都应当平静地说「没能核对」。不联网。
"""
import os
import shutil
import sys
import unittest

from .helpers import TempRepo, bin_without_gh, copy_kit, fill_protection_config, make_fake_gh, make_temp_dir, run

SCRIPT = 'scripts/guard/session_start.py'


class SessionStartTest(unittest.TestCase):
    def setUp(self):
        self.temp = make_temp_dir('guard-session-start-')
        self.repo = TempRepo(os.path.join(self.temp, 'repo'), files={'README.md': 1})
        self.only_git = bin_without_gh(os.path.join(self.temp, 'only-git'))

    def tearDown(self):
        shutil.rmtree(self.temp, ignore_errors=True)

    def start(self, directory=None, path=None, scenario='ok'):
        directory = directory or self.repo.dir
        env = {'PATH': path or self.only_git, 'FAKE_GH_SCENARIO': scenario}
        result = run([sys.executable, os.path.join(directory, SCRIPT)], directory, '{"hook_event_name": "SessionStart"}', env)
        self.assertEqual(result.returncode, 0, f'会话开始体检永远退出 0：{result.stdout}{result.stderr}')
        return result.stdout

    def hooks_path(self):
        return self.repo.run(['git', 'config', '--get', 'core.hooksPath']).stdout.strip()

    def test_enables_git_hooks_and_reports_missing_gh(self):
        out = self.start()
        self.assertEqual(self.hooks_path(), '.githooks', '没启用就启用')
        self.assertIn('已启用', out)
        self.assertIn('没能核对', out)
        self.assertIn('还没填好', out, '约定文件还是占位时，先说这个')
        self.assertNotIn('已启用', self.start(), '已经启用过的，第二次不再啰嗦')

    def test_no_gh_and_no_remote(self):
        fill_protection_config(self.repo.dir)
        self.assertIn('还没有远端', self.start())
        self.repo.git('remote', 'add', 'origin', 'https://github.com/acme/demo.git')
        self.assertIn('没装 gh', self.start())

    def test_lock_results_with_fake_gh(self):
        fill_protection_config(self.repo.dir)
        self.repo.git('remote', 'add', 'origin', 'https://github.com/acme/demo.git')
        fake = os.path.join(self.temp, 'fake-bin')
        make_fake_gh(fake)
        path = f'{fake}{os.pathsep}{self.only_git}'
        self.assertIn('一致', self.start(path=path, scenario='ok'))
        warning = self.start(path=path, scenario='unprotected')
        self.assertIn('⚠', warning)
        self.assertIn('先告诉用户', warning)
        self.assertIn('钩子登记册.md 本钩子名下追加一行', warning, '提醒文案末尾要带登记那句话（AGENTS.md E 段）')
        log = self.repo.read_log()
        self.assertIn('｜GitHub 锁体检｜锁不对｜', log)

    def test_does_not_override_another_hooks_dir(self):
        self.repo.git('config', 'core.hooksPath', '.husky')
        out = self.start()
        self.assertEqual(self.hooks_path(), '.husky')
        self.assertIn('没有自动改', out)

    def test_restores_lost_executable_bit(self):
        hook = os.path.join(self.repo.dir, '.githooks', 'pre-push')
        os.chmod(hook, 0o644)
        out = self.start()
        self.assertTrue(os.access(hook, os.X_OK))
        self.assertIn('pre-push', out)

    def test_outside_a_git_repo(self):
        plain = os.path.join(self.temp, 'plain')
        os.makedirs(plain)
        copy_kit(plain)
        out = self.start(directory=plain)
        self.assertIn('还不是 git 仓库', out)

    def test_broken_guard_module_still_exits_zero(self):
        with open(os.path.join(self.repo.dir, 'scripts/guard/github_lock.py'), 'w', encoding='utf-8') as handle:
            handle.write('这不是 Python 代码\n')
        out = self.start()
        self.assertIn('没能运行', out)


if __name__ == '__main__':
    unittest.main()
