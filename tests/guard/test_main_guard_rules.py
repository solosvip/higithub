"""主线守卫的判定规则（纯函数，不碰磁盘和网络）：各种命令写法该拦还是该放。

防的问题：AI 在 main 上直接提交、向 main 推送、改掉 GitHub 上的锁；同时不能误拦正常干活
（在分支上提交推送、提交说明里提到 push main、别的仓库、只读的 gh api）。
"""
import unittest

from main_guard import judge_command

REPO = '/work/proj'
OTHER = '/work/other'


class FakeEnv:
    def __init__(self, branch='main', has_commits=True, lacks_main=False):
        self.cwd = REPO
        self.branch = branch
        self._has_commits = has_commits
        self._lacks_main = lacks_main
        self.remotes_asked = []

    @staticmethod
    def _inside(path):
        return path == REPO or path.startswith(REPO + '/')

    def branch_of(self, path):
        return self.branch if self._inside(path) else 'main'

    def branch_exists(self, path, name):
        return name in ('main', 'feature-a', 'feat/x')

    def is_this_repo(self, path):
        return self._inside(path)

    def has_commits(self, path):
        return self._has_commits

    def remote_lacks_main(self, path, remote):
        self.remotes_asked.append(remote)
        return self._lacks_main


def kind_of(command, branch='main', **options):
    verdict = judge_command(command, FakeEnv(branch, **options))
    return verdict.kind if verdict else None


class MainCommitTest(unittest.TestCase):
    def test_new_commits_on_main_are_blocked(self):
        for command in [
            'git commit -m "x"', 'git commit --amend --no-edit', 'git commit --no-verify -m x', 'git -c user.name=x commit -m x',
            'git merge feature-a', 'git merge --no-ff feature-a', 'git cherry-pick abc123', 'git revert HEAD',
            'git rebase origin/main', 'git am fix.patch', 'FOO=1 git commit -m x', 'env GIT_AUTHOR_NAME=x git commit -m x',
            "bash -c 'git commit -m x'", 'git add -A && git commit -m x', f'cd {REPO} && git commit -m x',
            f'git -C {REPO} commit -m x', f'git -C {REPO}/sub commit -m x', '/usr/bin/git commit -m x',
            "git commit -q -F - <<'EOF'\n修了 git push origin main 的说明\nEOF",
        ]:
            with self.subTest(command=command):
                verdict = judge_command(command, FakeEnv('main'))
                self.assertEqual(verdict.kind if verdict else None, 'main-commit')
                self.assertIn('git switch -c', verdict.message, '拦下时要告诉 AI 怎么做：先开分支')

    def test_read_only_and_sync_on_main_are_allowed(self):
        for command in [
            'git status', 'git log --oneline -3', 'git diff --stat', 'git fetch origin', 'git pull', 'git pull --ff-only',
            'git merge --ff-only origin/main', 'git merge --abort', 'git rebase --abort', 'git cherry-pick --abort',
            'git revert --quit', 'git reset --hard origin/main', 'git switch -c feat/x', 'git checkout -b feat/x',
            'git branch -d old', 'git stash', 'git add -A', 'git worktree add ../wt -b feat/y', 'git commit-tree HEAD^{tree} -m x',
            'git push origin --tags', 'echo "git commit -m x"', 'git log --grep="git push origin main"',
            'git switch -c feat/x && git commit -m x', 'git checkout -b feat/x && git commit -m x',
            'git switch feat/x && git commit -m x', 'git checkout feature-a && git commit -m x',
        ]:
            with self.subTest(command=command):
                self.assertIsNone(kind_of(command, 'main'))

    def test_feature_branch_work_is_allowed(self):
        for command in [
            'git commit -m x', "git commit -m '改了 git push origin main 的说明'", 'git merge main', 'git rebase main',
            'git cherry-pick abc', 'git revert HEAD', 'git push', 'git push origin feat/x', 'git push -u origin feat/x',
            'git push -u origin HEAD', 'git push origin HEAD', 'git push --force origin feat/x', 'git push --delete origin feat/x',
            'git push -o ci.skip origin feat/x', 'git switch main && git pull --ff-only',
            'git push -u origin feat/x 2>&1 | tail -3', 'git push origin feat/x > push.log 2>&1',
        ]:
            with self.subTest(command=command):
                self.assertIsNone(kind_of(command, 'feat/x'))

    def test_switching_back_to_main_then_committing_is_blocked(self):
        for command in ['git switch main && git commit -m x', 'git checkout main && git commit -m x', 'git switch main && git merge feat/x']:
            with self.subTest(command=command):
                self.assertEqual(kind_of(command, 'feat/x'), 'main-commit')

    def test_first_commit_of_an_empty_repo_is_allowed(self):
        self.assertIsNone(kind_of('git commit -m 起点', 'main', has_commits=False))
        self.assertIsNone(kind_of('git add -A && git commit -m 起点', 'main', has_commits=False))
        # 第一次提交之后仓库里就有提交了，同一条命令里的第二次提交照拦
        self.assertEqual(kind_of('git commit -m 起点 && git commit -m 第二次', 'main', has_commits=False), 'main-commit')
        # 例外只给「提交」：认不出目录时照样要求写明路径
        self.assertEqual(kind_of('cd "$X" && git commit -m 起点', 'main', has_commits=False), 'unknown-dir')


class MainPushTest(unittest.TestCase):
    def test_pushes_to_main_are_blocked_in_every_form(self):
        for command in [
            'git push origin main', 'git push origin HEAD:main', 'git push origin HEAD:refs/heads/main', 'git push origin +feat/x:main',
            'git push --force origin main', 'git push -f origin main', 'git push --force-with-lease origin main',
            'git push --force-with-lease=main:abc origin main', 'git push origin --delete main', 'git push origin :main',
            'git push --all', 'git push origin --mirror', "git push origin 'refs/heads/*:refs/heads/*'", 'git push --no-verify origin main',
            'git push -o ci.skip origin main', 'git push origin feat/x main', 'bash -c "git push origin main"',
            f'git -C {REPO} push origin main', f'cd {REPO} && git push origin main', 'git push origin main 2>&1 | tail -3',
        ]:
            with self.subTest(command=command):
                verdict = judge_command(command, FakeEnv('feat/x'))
                self.assertEqual(verdict.kind if verdict else None, 'main-push')
                self.assertIn('gh pr create', verdict.message, '拦下时要告诉 AI 怎么做：推分支、开 PR')

    def test_push_without_target_while_on_main_is_blocked(self):
        for command in ['git push', 'git push origin', 'git push -u origin HEAD', 'git push origin HEAD', 'git push 2>&1 | tail -3']:
            with self.subTest(command=command):
                self.assertEqual(kind_of(command, 'main'), 'main-push')

    def test_first_push_when_remote_has_no_main_is_allowed(self):
        env = FakeEnv('main', lacks_main=True)
        self.assertIsNone(judge_command('git push -u origin main', env))
        self.assertIsNone(judge_command('git push upstream main', env))
        self.assertIsNone(judge_command('git push', env))
        self.assertEqual(env.remotes_asked, ['origin', 'upstream', None], '要问的是命令里写的远端；没写时交给调用方找默认远端')
        # 认不出目录时查不了远端，照拦
        self.assertEqual(kind_of('cd "$X" && git push origin main', 'main', lacks_main=True), 'main-push')

    def test_remote_is_only_asked_when_about_to_block(self):
        env = FakeEnv('feat/x', lacks_main=True)
        judge_command('git push origin feat/x && git status', env)
        self.assertEqual(env.remotes_asked, [], '放行的推送不该去查远端（查远端要联网，慢）')


class ScopeTest(unittest.TestCase):
    def test_other_repos_are_not_our_business(self):
        for command in [f'git -C {OTHER} commit -m x', f'cd {OTHER} && git push origin main', f'git -C {OTHER} push --force origin main']:
            with self.subTest(command=command):
                self.assertIsNone(kind_of(command, 'main'))

    def test_unknown_directory(self):
        self.assertEqual(kind_of('cd "$WORK" && git commit -m x'), 'unknown-dir')
        self.assertEqual(kind_of('cd "$WORK" && git push'), 'unknown-dir')
        self.assertEqual(kind_of('cd $(git rev-parse --show-toplevel) && git commit -m x'), 'unknown-dir')
        self.assertEqual(kind_of('cd "$WORK" && git push origin main'), 'main-push')
        self.assertIsNone(kind_of('cd "$WORK" && git status'))
        self.assertIsNone(kind_of('cd "$WORK" && git push origin feat/x'))
        self.assertIsNone(kind_of('cd ~/elsewhere && git status'))


class GithubWriteTest(unittest.TestCase):
    def test_settings_writes_are_blocked(self):
        for command in [
            'gh api -X PUT repos/acme/demo/branches/main/protection', 'gh api --method DELETE repos/a/b/branches/main/protection',
            'gh api --method=PATCH repos/a/b -f private=false', 'gh api -XPUT repos/a/b/x', 'gh api repos/a/b -f description=x',
            'gh api repos/a/b -F private=false', 'gh api repos/a/b/transfer -f new_owner=x', 'gh api repos/a/b --input body.json',
            'gh api -H "Accept: application/vnd.github+json" -X PATCH repos/a/b', 'gh api repos/a/b/rulesets -fname=x',
            "gh api graphql -f query='mutation { deleteRepository(input:{}) { clientMutationId } }'",
            'gh repo edit --visibility public', 'gh repo delete x/y --yes', 'gh repo archive x/y', 'gh repo unarchive x/y',
            'gh repo rename new-name', 'gh repo deploy-key add key.pub', 'gh ruleset create', 'gh ruleset delete 3',
            'gh secret set TOKEN', 'gh secret delete TOKEN', 'gh variable set NAME', 'gh variable delete NAME',
        ]:
            with self.subTest(command=command):
                verdict = judge_command(command, FakeEnv())
                self.assertEqual(verdict.kind if verdict else None, 'github-write')
                self.assertIn('用户本人', verdict.message)
                self.assertIn('!', verdict.message, '要告诉 AI 用户怎么自己执行（输入 ! 加命令）')
                self.assertIn('github_lock.py --apply', verdict.message, '要说明唯一的例外：锁丢了，用户同意后跑恢复')

    def test_reads_are_allowed(self):
        for command in [
            'gh api repos/a/b/branches/main/protection', 'gh api repos/a/b --jq .full_name', 'gh api -X GET repos/a/b -f per_page=1',
            'gh api repos/a/b/pulls --paginate -q ".[].number"', "gh api graphql -f query='query { viewer { login } }'",
            'gh pr create --title x --body y', 'gh pr merge 3 --merge --delete-branch', 'gh pr view 3', 'gh pr list', 'gh run list',
            'gh repo view', 'gh repo clone x/y', 'gh repo deploy-key list', 'gh auth status', 'gh ruleset list', 'gh ruleset view 3',
            'gh ruleset check main', 'gh secret list', 'gh variable list', 'echo "gh api -X DELETE repos/a/b"',
        ]:
            with self.subTest(command=command):
                self.assertIsNone(kind_of(command))


if __name__ == '__main__':
    unittest.main()
