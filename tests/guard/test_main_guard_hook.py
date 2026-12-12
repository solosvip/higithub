"""主线守卫会话钩子端到端：在临时仓库里真的运行 hook_main_guard.py，像 Claude Code / Codex 那样从标准输入喂 JSON。

防的问题：钩子脚本本身跑不起来（导入错、路径错）时 Claude Code 只当「钩子出错」放行，守卫静默失效；
worktree、别的仓库、第一次提交、第一次推送这些和真 git 打交道的判断，纯函数测不到。
远端一律是本机的空仓库或不存在，不联网。
"""
import json
import os
import shutil
import unittest

from .helpers import REMINDER, TempRepo, bash, make_bare_remote, make_temp_dir, run, run_hook

SCRIPT = 'hook_main_guard.py'


class MainGuardHookTest(unittest.TestCase):
    def setUp(self):
        self.temp = make_temp_dir('guard-main-hook-')
        self.repo = TempRepo(os.path.join(self.temp, 'repo'), files={'README.md': 3})
        self.other = TempRepo(os.path.join(self.temp, 'other'), files={'x.txt': 1}, kit=False)

    def tearDown(self):
        shutil.rmtree(self.temp, ignore_errors=True)

    def hook(self, payload, **options):
        return run_hook(self.repo.dir, SCRIPT, payload, **options)

    def assertPass(self, result, case):
        self.assertEqual(result.returncode, 0, f'{case}：应当放行，实际 {result.returncode}：{result.stderr}')

    def assertBlocked(self, result, must_have, case):
        self.assertEqual(result.returncode, 2, f'{case}：应当拦下（退出码 2），实际 {result.returncode}：{result.stderr}')
        self.assertIn(must_have, result.stderr, case)
        self.assertIn(REMINDER, result.stderr, f'{case}：拦截文案末尾要带登记那句话（AGENTS.md E 段）')

    def add_remote_with_main(self):
        remote = make_bare_remote(os.path.join(self.temp, 'remote.git'))
        self.repo.git('remote', 'add', 'origin', remote)
        self.repo.git('push', '-q', 'origin', 'main')
        return remote

    def test_unrelated_commands_pass(self):
        self.assertPass(self.hook({'tool_name': 'Read', 'tool_input': {'file_path': 'x'}}), '不是命令行工具')
        self.assertPass(self.hook(bash('ls -la')), '命令里没有 git 和 gh')
        self.assertPass(self.hook(bash('git status && git log --oneline -3')), '在 main 上只读')
        self.assertPass(self.hook(bash('git pull --ff-only')), '在 main 上同步')
        self.assertPass(self.hook({}), '标准输入是空的')

    def test_commit_on_main_is_blocked_and_logged(self):
        result = self.hook(bash('git commit -m "改了 a"'))
        self.assertBlocked(result, '主线守卫', '在 main 上提交')
        self.assertIn('git switch -c', result.stderr, '要告诉 AI 先开分支')
        codex = self.hook({'tool_name': 'Bash', 'tool_input': {'command': ['bash', '-lc', 'git commit -m "codex 提交"']}})
        self.assertBlocked(codex, '主线守卫', 'Codex 的数组写法也认得')
        log = self.repo.read_log().strip().split('\n')
        self.assertEqual(len(log), 2, '每次拦下记一行')
        for line in log:
            self.assertRegex(line, r'^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}｜主线守卫｜在main上提交｜.+$')

    def test_push_to_main_is_blocked_when_remote_has_main(self):
        self.add_remote_with_main()
        self.assertBlocked(self.hook(bash('git push origin main')), 'gh pr create', '远端已有 main，在 main 上推 main')
        self.assertBlocked(self.hook(bash('git push')), 'gh pr create', '人站在 main 上，不带目标地推')

    def test_push_to_main_is_blocked_when_remote_cannot_be_checked(self):
        self.repo.git('remote', 'add', 'origin', os.path.join(self.temp, '不存在的远端.git'))
        self.assertBlocked(self.hook(bash('git push origin main')), 'gh pr create', '查不到远端时按拦处理')
        self.assertBlocked(self.hook(bash('git push nowhere main')), 'gh pr create', '远端名字都不存在')

    def test_first_push_to_an_empty_remote_is_allowed(self):
        remote = make_bare_remote(os.path.join(self.temp, 'empty.git'))
        self.repo.git('remote', 'add', 'origin', remote)
        self.assertPass(self.hook(bash('git push -u origin main')), '远端还没有 main：新仓库的第一次推送')
        self.assertPass(self.hook(bash('git push')), '不带目标、默认远端还没有 main')

    def test_first_commit_of_an_empty_repo_is_allowed(self):
        empty = TempRepo(os.path.join(self.temp, 'empty'), commit=False)
        empty.git('add', '-A')
        hook = lambda command: run_hook(empty.dir, SCRIPT, bash(command))  # noqa: E731
        self.assertPass(hook('git commit -m 起点'), '还没有任何提交时的第一次提交')
        self.assertBlocked(hook('git commit -m 起点 && git commit --allow-empty -m 第二次'), '主线守卫', '第一次之后的提交照拦')

    def test_feature_branch_work(self):
        self.add_remote_with_main()
        self.repo.git('switch', '-q', '-c', 'feat/a')
        self.assertPass(self.hook(bash('git commit -m "改了 a"')), '开了分支以后提交')
        self.assertPass(self.hook(bash('git push -u origin feat/a')), '推自己的分支')
        self.assertBlocked(self.hook(bash('git push origin HEAD:main')), 'gh pr create', '在分支上往 main 推')
        self.assertBlocked(self.hook(bash('git switch main && git commit -m x')), '主线守卫', '先切回 main 再提交')

    def test_other_repo_is_ignored(self):
        self.assertPass(self.hook(bash(f'git -C {json.dumps(self.other.dir)} commit -m x')), '别的仓库在 main 上提交')
        self.assertPass(self.hook(bash(f'cd {json.dumps(self.other.dir)} && git push origin main')), '别的仓库推 main')
        self.assertPass(self.hook(bash('git commit -m x'), cwd=self.other.dir), '在别的仓库目录里提交')

    def test_worktree_counts_as_the_same_repo(self):
        worktree = os.path.join(self.temp, 'wt')
        self.repo.git('worktree', 'add', '-q', '-b', 'feat/wt', worktree)
        self.assertPass(self.hook(bash(f'git -C {json.dumps(worktree)} commit -m x')), 'worktree 的分支上提交')
        self.assertBlocked(self.hook(bash(f'git -C {json.dumps(worktree)} push origin main')), 'gh pr create', 'worktree 里推 main')
        self.repo.git('switch', '-q', '-c', 'feat/main-dir')
        self.repo.git('worktree', 'add', '-q', os.path.join(self.temp, 'wt-main'), 'main')
        in_main_wt = self.hook(bash('git commit -m x'), cwd=os.path.join(self.temp, 'wt-main'))
        self.assertBlocked(in_main_wt, '主线守卫', '在检出 main 的 worktree 里提交')

    def test_unknown_directory_is_blocked(self):
        self.assertBlocked(self.hook(bash('cd "$PROJECT_DIR" && git commit -m x')), '认不出', '路径里有变量')

    def test_github_writes_are_blocked_reads_pass(self):
        self.assertBlocked(self.hook(bash('gh api -X DELETE repos/acme/demo/branches/main/protection')), '用户本人', '改 GitHub 设置')
        self.assertBlocked(self.hook(bash('gh repo edit --visibility public')), '用户本人', '改仓库可见性')
        self.assertPass(self.hook(bash('gh api repos/acme/demo/branches/main/protection')), '只读的 gh api')
        self.assertPass(self.hook(bash('gh pr create --fill')), '开 PR')

    def configured(self):
        """两家配置里写的全部钩子命令：[(工具名, 事件, matcher, 命令串, 要补的环境变量)]"""
        found = []
        for name, rel, env in [('Claude Code', '.claude/settings.json', {'CLAUDE_PROJECT_DIR': self.repo.dir}),
                               ('Codex', '.codex/hooks.json', {})]:
            with open(os.path.join(self.repo.dir, rel), encoding='utf-8') as handle:
                hooks = json.load(handle)['hooks']
            found += [(name, event, entry.get('matcher'), hook['command'], env)
                      for event, entries in hooks.items() for entry in entries for hook in entry['hooks']]
        return found

    def test_configured_commands_really_run(self):
        """配置文件里写的命令串本身要能跑起来：命令写错（路径、变量名）的话，钩子会静默失效"""
        payload = json.dumps({'cwd': self.repo.dir, 'tool_name': 'Bash', 'tool_input': {'command': 'git commit -m x'}})
        configured = self.configured()
        for name in ('Claude Code', 'Codex'):
            commands = [(c, env) for n, event, matcher, c, env in configured if n == name and (event, matcher) == ('PreToolUse', 'Bash')]
            for script in ('hook_main_guard.py', 'hook_commit_review.py'):
                self.assertTrue(any(script in c for c, _ in commands), f'{name} 的配置里要接上 {script}')
            guard, env = next((c, env) for c, env in commands if SCRIPT in c)
            result = run(['sh', '-c', guard], self.repo.dir, payload, env)
            self.assertEqual(result.returncode, 2, f'{name} 配置里的命令要真的能拦下 main 上的提交：{result.stderr}')
        start = [c for n, event, _, c, _ in configured if (n, event) == ('Claude Code', 'SessionStart')]
        self.assertTrue(any('scripts/guard/session_start.py' in c for c in start), 'Claude Code 开会话要跑体检')

    def test_configured_commands_stand_aside_where_the_kit_is_not_installed(self):
        """初始化分支合进 main 之前，切到 main 时 scripts/guard/ 整个不在，会话却已经按装了钩子的配置开着。
        python3 找不到脚本时退出码正好是 2，Claude Code 当成「拦下」：会话里每条命令、连切回分支都会被拦死。
        所以整个护栏文件夹不在时要放行；护栏装了、只缺某个脚本，照常报错，坏了要看得见。"""
        payload = json.dumps({'cwd': self.repo.dir, 'tool_name': 'Bash', 'tool_input': {'command': 'git switch chore/project-init'}})
        configured = self.configured()
        guard_dir = os.path.join(self.repo.dir, 'scripts', 'guard')
        away = os.path.join(self.temp, 'guard-away')
        shutil.move(guard_dir, away)
        # 只看套件自己的钩子：项目另接的钩子（比如它自己的合并闸门）不归套件管，临时仓库里也没有它的脚本
        kit_hooks = [entry for entry in configured if 'scripts/guard/' in entry[3]]
        self.assertTrue(kit_hooks)
        for name, event, _, command, env in kit_hooks:
            result = run(['sh', '-c', command], self.repo.dir, payload, env)
            self.assertEqual(result.returncode, 0, f'{name} 的 {event} 钩子在没装护栏的分支上要放行：{result.stderr}')
        shutil.move(away, guard_dir)
        os.remove(os.path.join(guard_dir, SCRIPT))
        for name, _, _, command, env in configured:
            if SCRIPT in command:
                result = run(['sh', '-c', command], self.repo.dir, payload, env)
                self.assertNotEqual(result.returncode, 0, f'{name}：护栏装了却缺 {SCRIPT}，要报错，不能悄悄放行')


if __name__ == '__main__':
    unittest.main()
