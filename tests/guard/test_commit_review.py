"""提交前拷问钩子：在临时仓库里真的运行 hook_commit_review.py。

防的问题：AI 提交前不自检（靠自觉的环节实测会衰减到 0）；暂存和提交写在一起、或绕过暂存区，
钩子看到的就不是最终要提交的内容；同时不能误拦：别的仓库、提交说明里的字、没暂存任何东西的提交。
"""
import json
import os
import shutil
import unittest

from .helpers import REMINDER, TempRepo, bash, make_temp_dir, run_hook
from shell_words import analyze_commit, commit_bypasses_staging

SCRIPT = 'hook_commit_review.py'


class CommandParsingTest(unittest.TestCase):
    def test_bypassing_the_staging_area(self):
        for args in [['-a', '-m', 'x'], ['-am', 'x'], ['--all'], ['-o', 'src/a.py'], ['--only', 'x'], ['-i', 'x'], ['-p'],
                     ['--patch'], ['src/a.py', '-m', 'x'], ['-m', 'x', '--', 'src/a.py']]:
            with self.subTest(args=args):
                self.assertTrue(commit_bypasses_staging(args))
        for args in [['-m', '修好 -a 参数'], ['-q', '-F', '-'], ['--amend', '--no-edit'], ['-m', 'x', '--author', 'A <a@b>'],
                     ['--message=git add x'], ['-sm', 'x'], ['-v'], ['--fixup', 'abc'], ['-m', 'x', '--']]:
            with self.subTest(args=args):
                self.assertFalse(commit_bypasses_staging(args))

    def test_analyze_commit(self):
        result = analyze_commit('git add -A && git -C /x commit -m "git add y"', '/repo')
        self.assertEqual(result.commit_dirs, ['/x'])
        self.assertEqual(result.staging_dirs, ['/repo'])
        heredoc = analyze_commit("git commit -q -F - <<'EOF'\n说明\n\ngit add -A && git commit -a\nEOF", '/repo')
        self.assertEqual((heredoc.commit_dirs, heredoc.staging_dirs, heredoc.bypasses_staging), (['/repo'], [], False))
        self.assertEqual(analyze_commit('cd "$X" && git commit -m x', '/repo').commit_dirs, [None])

    def test_redirections_are_not_paths(self):
        # 2026-12-06 实战：`git commit -q -F m.txt 2>&1 | head -3` 被误判成「commit 后面写了文件路径」（把 2> 当成路径）
        for command in ['git commit -q -F m.txt 2>&1 | head -3', 'git commit -m x > out.log', 'git commit -m x 2>/dev/null',
                        'git commit -m x &> log', 'git commit -m x >>log 2>&1', 'git commit -m x 1>&2', 'git commit -m "a > b"',
                        'git commit -F - <<< "说明"']:
            with self.subTest(command=command):
                self.assertFalse(analyze_commit(command, '/repo').bypasses_staging)
        self.assertTrue(analyze_commit('git commit -m x src/a.py 2>&1', '/repo').bypasses_staging, '真带了路径照样拦')


class CommitReviewHookTest(unittest.TestCase):
    def setUp(self):
        self.temp = make_temp_dir('guard-commit-review-')
        self.repo = TempRepo(os.path.join(self.temp, 'repo'), files={'src/a.py': 100, 'src/old.py': 40})
        self.repo.git('switch', '-q', '-c', 'feat/x')
        self.round = 0

    def tearDown(self):
        shutil.rmtree(self.temp, ignore_errors=True)

    def hook(self, payload, **options):
        return run_hook(self.repo.dir, SCRIPT, payload, **options)

    def stage_fresh(self):
        """每轮改一下 a.py 再暂存，得到一份新的暂存内容（同一份内容第二次会被放行）"""
        self.round += 1
        self.repo.write('src/a.py', 100 + self.round)
        self.repo.git('add', 'src/a.py')
        return f'src/a.py：100 → {100 + self.round} 行'

    def assertPass(self, result, case):
        self.assertEqual(result.returncode, 0, f'{case}：应当放行，实际 {result.returncode}：\n{result.stderr}')

    def assertAsked(self, result, must_have, case):
        self.assertEqual(result.returncode, 2, f'{case}：应当拦下并拷问，实际 {result.returncode}：\n{result.stderr}')
        for text in must_have:
            self.assertIn(text, result.stderr, case)
        self.assertIn(REMINDER, result.stderr, f'{case}：文案末尾要带登记那句话')

    def test_ignores_other_commands(self):
        self.assertPass(self.hook({'tool_name': 'Read', 'tool_input': {'file_path': 'x'}}), '不是命令行工具')
        self.assertPass(self.hook(bash('git status && git log --oneline -3')), '不是提交命令')
        self.assertPass(self.hook(bash('git commit-tree HEAD^{tree} -m x')), 'commit-tree 不是提交')
        self.assertPass(self.hook(bash('git commit -m "什么都没暂存"')), '没有暂存任何内容，提交本身会失败')

    def test_ask_first_then_pass(self):
        line = self.stage_fresh()
        first = self.hook(bash('git commit -m "改了 a"'))
        self.assertAsked(first, [line, '1. ', '6. ', '不能只答', '行数检查：通过', '行宽检查：通过', '不搭界'], '第一次提交')
        self.assertNotIn('7. ', first.stderr, '没改界面文件时不出现界面那一问')
        self.assertPass(self.hook(bash('git commit -m "改了 a"')), '同一份暂存内容第二次放行')
        self.assertAsked(self.hook(bash('git commit -m "改了 a"')), [line], '放行一次后再提交同一份内容，重新拷问')
        self.assertPass(self.hook(bash('git commit -m "改了 a"')), '回答后放行')

    def test_ui_files_and_deletions(self):
        self.repo.write('web/page.css', 30)
        self.repo.git('add', 'web/page.css')
        self.repo.git('rm', '-q', 'src/old.py')
        result = self.hook(bash('git commit -m "加页面"'))
        self.assertAsked(result, ['web/page.css（新文件）：30 行', 'src/old.py（已删除）', '7. ', 'DESIGN.md 的令牌', '4px'], '改了界面文件')
        self.assertPass(self.hook(bash('git commit -m "加页面"')), '回答后放行')

    def test_project_questions_follow_the_common_ones(self):
        guard_json = os.path.join(self.repo.dir, 'scripts', 'guard', 'guard.json')
        with open(guard_json, encoding='utf-8') as file:
            raw = json.load(file)
        raw['commit_questions'] = {'说明': '测试用', '值': ['本项目第一问？', '本项目第二问？']}
        with open(guard_json, 'w', encoding='utf-8') as file:
            json.dump(raw, file, ensure_ascii=False)
        line = self.stage_fresh()
        result = self.hook(bash('git commit -m "改了 a"'))
        self.assertAsked(result, [line, '6. ', '7. 本项目第一问？', '8. 本项目第二问？'], '项目自己的问题排在通用几问后面')
        self.assertNotIn('9. ', result.stderr, '没改界面文件时不出现界面那一问')

    def test_project_ui_question_and_ui_folders(self):
        guard_json = os.path.join(self.repo.dir, 'scripts', 'guard', 'guard.json')
        with open(guard_json, encoding='utf-8') as file:
            raw = json.load(file)
        raw['ui_question'] = {'说明': '测试用', '值': '本项目的界面问法？'}
        raw['ui_paths'] = {'说明': '测试用', '值': ['src/draw/']}
        with open(guard_json, 'w', encoding='utf-8') as file:
            json.dump(raw, file, ensure_ascii=False)
        self.repo.write('src/draw/shape.py', 12)
        self.repo.git('add', 'src/draw/shape.py')
        result = self.hook(bash('git commit -m "改画法"'))
        self.assertAsked(result, ['7. 本项目的界面问法？'], '界面目录里的改动按项目自己的问法多问一句')
        self.assertNotIn('4px', result.stderr, '项目换了问法，就不再问默认那句')

    def test_rule_violations_are_listed(self):
        self.repo.write('src/huge.py', 901)
        self.repo.put('src/wide.py', ['x = "' + 'word ' * 40 + '"'])
        self.repo.git('add', '-A')
        result = self.hook(bash('git commit -m x'))
        self.assertAsked(result, ['src/huge.py（新文件）：901 行', '行数检查不通过', '行宽检查不通过', 'src/wide.py 第 1 行'], '违反规则')

    def test_recognizes_commit_forms(self):
        forms = [
            bash('git -c user.name=测试 commit -m x'), bash('git --no-pager commit -m x'),
            bash('git commit -m "修好 -a 参数和 git add 的说明"'), bash('git commit -m x && git push --all'),
            bash("git commit -q -F - <<'EOF'\n修了一个问题\n\ngit add -A && git commit -a 这种写法以后不用了\nEOF"),
            bash('bash -c "git commit -m x"'),
            {'tool_name': 'Bash', 'tool_input': {'command': ['bash', '-lc', 'git commit -m "codex 提交"']}},
        ]
        for payload in forms:
            with self.subTest(command=payload['tool_input']['command']):
                line = self.stage_fresh()
                self.assertAsked(self.hook(payload), [line], '认得这种提交写法')
                self.assertPass(self.hook(payload), '回答后放行')

    def test_staging_and_commit_must_be_separate(self):
        self.stage_fresh()
        quoted = json.dumps(self.repo.dir)
        for command in ['git add -A && git commit -m x', 'git stage . && git commit -m x', 'git rm -q x.py; git commit -m x',
                        f'git -C {quoted} add . && git -C {quoted} commit -m x', 'git commit -am "x"', 'git commit --all -m x',
                        'git commit -o src/a.py -m x', 'git commit src/a.py -m x']:
            with self.subTest(command=command):
                result = self.hook(bash(command))
                self.assertEqual(result.returncode, 2)
                self.assertIn('先单独', result.stderr)
                self.assertIn(REMINDER, result.stderr)

    def test_other_repos_and_unknown_directories(self):
        other = TempRepo(os.path.join(self.temp, 'other'), files={'src/x.py': 10}, kit=False)
        other.write('src/x.py', 50)
        other.git('add', 'src/x.py')
        self.stage_fresh()
        quoted = json.dumps(other.dir)
        self.assertPass(self.hook(bash('git commit -m x'), cwd=other.dir), '在别的仓库里提交')
        self.assertPass(self.hook(bash(f'cd {quoted} && git commit -m x')), '先 cd 到别的仓库再提交')
        self.assertPass(self.hook(bash(f'git -C {quoted} commit -m x')), '用 -C 提交别的仓库')
        unknown = self.hook(bash('cd "$PROJECT_DIR" && git commit -m x'))
        self.assertEqual(unknown.returncode, 2, '认不出要提交哪个仓库时，宁可拦下')
        self.assertIn('认不出', unknown.stderr)

    def test_worktree_is_the_same_repo(self):
        worktree = os.path.join(self.temp, 'wt')
        self.repo.git('worktree', 'add', '-q', '-b', 'wt-1', worktree)
        with open(os.path.join(worktree, 'src/a.py'), 'w', encoding='utf-8') as handle:
            handle.write(''.join(f'# 另开目录 第 {i + 1} 行\n' for i in range(120)))
        self.repo.git('add', 'src/a.py', cwd=worktree)
        self.assertAsked(self.hook(bash('git commit -m x'), cwd=worktree), ['src/a.py：100 → 120 行'], '在 worktree 里提交')
        self.assertPass(self.hook(bash('git commit -m x'), cwd=worktree), 'worktree 里同一份暂存第二次放行')
        together = self.hook(bash('git add -A && git commit -m x'), cwd=worktree)
        self.assertEqual(together.returncode, 2, 'worktree 里暂存和提交写在一条命令，同样拦下')

    def test_trigger_log(self):
        self.stage_fresh()
        self.hook(bash('git commit -m x'))
        self.hook(bash('git commit -m x'))
        self.hook(bash('git add -A && git commit -m x'))
        lines = self.repo.read_log().strip().split('\n')
        self.assertEqual(len(lines), 2, '每次拦下记一行，放行不记')
        for line in lines:
            self.assertRegex(line, r'^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}｜提交前拷问｜[^｜]+｜.+$')
        self.assertIn('｜拷问｜', lines[0])
        self.assertIn('｜要求分开暂存｜', lines[1])


if __name__ == '__main__':
    unittest.main()
