"""行数和行宽规则：纯函数的边界，加上在临时仓库里两种取改动的口径（暂存区、对比基准提交）。

防的问题：大文件悄悄变长、新文件一口气超过上限、把代码压进一行绕过行数规则；
同时不能误拦：原有长行没动、网址和长编码串、文档和第三方代码、没暂存的改动。
"""
import json
import os
import re
import shutil
import unittest

import guard_config
from file_lines import (Change, collect_changes, count_lines, describe_change, files_over_limit,
                        find_violations, new_files_over_soft_line, resolve_base)
from .helpers import KIT_ROOT, TempRepo, fixed_guard_config, fixed_guard_raw, make_temp_dir
from guard_git import commits_since, parse_added_lines
from line_width import find_wide_lines, is_too_wide, line_width

CONFIG = fixed_guard_config()


def wide(n, unit='word '):
    """造一行正好 n 个字符的代码；默认用带空格的单词填，免得被当成「拆不开的长编码串」放过"""
    body = (unit * n)[:n - len("x = ''")]
    return f"x = '{body}'"


class PureRulesTest(unittest.TestCase):
    def test_count_lines_matches_the_editor(self):
        self.assertEqual(count_lines(b''), 0)
        self.assertEqual(count_lines(b'a'), 1)
        self.assertEqual(count_lines(b'a\n'), 1)
        self.assertEqual(count_lines(b'a\nb'), 2)
        self.assertEqual(count_lines(b'a\r\nb\r\n'), 2)

    def test_line_count_rules(self):
        cases = [
            (None, 901, '超过 900 行上限'), (None, 900, None), (None, 600, None), (600, 601, '只许变短'), (600, 599, None),
            (950, 949, None), (950, 951, '超过 900 行上限'), (100, 600, None), (100, 950, '超过 900 行上限'), (500, 501, None),
        ]
        for before, after, reason in cases:
            with self.subTest(before=before, after=after):
                found = find_violations([Change('src/a.py', None, before, after)], CONFIG)
                if reason is None:
                    self.assertEqual(found, [])
                else:
                    self.assertEqual(len(found), 1)
                    self.assertIn(reason, found[0].reason)

    def test_new_file_over_soft_line_is_only_a_reminder(self):
        changes = [Change('a.py', None, None, 600), Change('b.py', None, 100, 600), Change('c.py', None, None, 400)]
        self.assertEqual([c.path for c in new_files_over_soft_line(changes, CONFIG)], ['a.py'])

    def test_describe_change(self):
        self.assertEqual(describe_change(Change('src/b.py', None, None, 120)), 'src/b.py（新文件）：120 行')
        self.assertEqual(describe_change(Change('src/c.py', 'src/old.py', 600, 610)), 'src/c.py（由 src/old.py 改名）：600 → 610 行')

    def test_width_counts_characters_not_bytes(self):
        self.assertFalse(is_too_wide(wide(160), 160))
        self.assertTrue(is_too_wide(wide(161), 160))
        self.assertFalse(is_too_wide(wide(160, '字'), 160), '160 个汉字不算超（按字符算，不按字节算）')
        self.assertTrue(is_too_wide(wide(161, '字'), 160))
        self.assertEqual(line_width(wide(160) + '\r'), 160, 'Windows 换行的 \\r 不算')

    def test_unsplittable_strings_are_exempt(self):
        self.assertFalse(is_too_wide(f"url = 'https://example.com/{'a' * 200}'", 160))
        self.assertFalse(is_too_wide(f"digest = '{'f0' * 60}'", 160))
        self.assertFalse(is_too_wide(f"img = 'data:image/png;base64,{'Q' * 200}'", 160))

    def test_parse_added_lines(self):
        diff = '\n'.join([
            'diff --git a/src/x.py b/src/x.py', '--- a/src/x.py', '+++ b/src/x.py', '@@ -0,0 +1,3 @@',
            '+++counter', '++++ 不是文件头', '+third',
            'diff --git a/gone.py b/gone.py', '--- a/gone.py', '+++ /dev/null', '@@ -1 +0,0 @@', '-old',
            'diff --git "a/sp ace\\tx.py" "b/sp ace\\tx.py"', '--- "a/sp ace\\tx.py"', '+++ "b/sp ace\\tx.py"', '@@ -5,0 +6 @@', '+added',
        ])
        self.assertEqual(parse_added_lines(diff), [
            ('src/x.py', 1, '++counter'), ('src/x.py', 2, '+++ 不是文件头'), ('src/x.py', 3, 'third'), ('sp ace\tx.py', 6, 'added'),
        ])

    def test_path_classification(self):
        self.assertTrue(CONFIG.is_source('src/a.py'))
        self.assertTrue(CONFIG.is_ui('web/page.css'))
        self.assertFalse(CONFIG.is_ui('src/a.py'))
        for path in ['docs/说明.md', 'node_modules/pkg/index.js', 'web/node_modules/x.js', '项目测试文件/试验.py', 'Makefile']:
            with self.subTest(path=path):
                self.assertFalse(CONFIG.is_source(path))
        raw = fixed_guard_raw()
        raw['skip_paths']['值'] = ['vendor/', 'src/generated/*.js', 'build.sh']
        custom = guard_config.from_dict(raw)
        for path in ['vendor/lib/a.py', 'src/generated/deep/x.js', 'build.sh']:
            with self.subTest(path=path):
                self.assertFalse(custom.is_source(path), '登记为不查的路径不算行数')
        self.assertTrue(custom.is_source('src/generated.py'))


class RepoChangesTest(unittest.TestCase):
    def setUp(self):
        self.temp = make_temp_dir('guard-file-rules-')
        self.repo = TempRepo(os.path.join(self.temp, 'repo'), kit=False, files={'src/a.py': 600, 'src/small.py': 100})
        self.repo.put('src/old.py', ['# 第一行', wide(300), '# 第三行'])
        self.repo.git('add', '-A')
        self.repo.git('commit', '-q', '-m', '老代码里本来就有长行')
        self.base = self.repo.git('rev-parse', 'HEAD').strip()

    def tearDown(self):
        shutil.rmtree(self.temp, ignore_errors=True)

    def staged(self):
        return find_violations(collect_changes(self.repo.dir, staged=True, config=CONFIG), CONFIG)

    def test_staged_rename_compares_with_the_original(self):
        self.repo.git('mv', 'src/a.py', 'src/b.py')
        with open(os.path.join(self.repo.dir, 'src/b.py'), 'a', encoding='utf-8') as handle:
            handle.write('# 追加\n' * 50)
        self.repo.git('add', 'src/b.py')
        found = self.staged()
        self.assertEqual(len(found), 1)
        self.assertEqual(describe_change(found[0].change), 'src/b.py（由 src/a.py 改名）：600 → 650 行')

    def test_only_staged_changes_count(self):
        self.repo.write('src/small.py', 950)
        self.assertEqual(self.staged(), [], '没暂存的改动不归提交前检查管')
        self.repo.git('add', 'src/small.py')
        self.assertEqual([v.change.path for v in self.staged()], ['src/small.py'])
        self.repo.git('rm', '-q', 'src/a.py')
        paths = [c.path for c in collect_changes(self.repo.dir, staged=True, config=CONFIG)]
        self.assertNotIn('src/a.py', paths, '删掉的文件不算')

    def test_first_commit_staged_uses_the_empty_tree(self):
        empty = TempRepo(os.path.join(self.temp, 'empty'), kit=False, commit=False, files={'src/new.py': 901})
        empty.git('add', '-A')
        found = find_violations(collect_changes(empty.dir, staged=True, config=CONFIG), CONFIG)
        self.assertEqual([describe_change(v.change) for v in found], ['src/new.py（新文件）：901 行'])

    def test_base_mode_includes_untracked_new_files(self):
        self.repo.write('src/a.py', 640)
        self.repo.write('src/brand_new.py', 901)
        self.repo.write('docs/长文档.md', 2000)
        found = {v.change.path: v.reason for v in find_violations(collect_changes(self.repo.dir, base=self.base, config=CONFIG), CONFIG)}
        self.assertEqual(sorted(found), ['src/a.py', 'src/brand_new.py'])

    def test_hard_line_without_base(self):
        self.repo.write('src/huge.py', 901)
        self.assertEqual([c.path for c in files_over_limit(self.repo.dir, CONFIG)], ['src/huge.py'])

    def test_resolve_base(self):
        self.assertEqual(resolve_base(self.repo.dir, ''), '')
        self.assertEqual(resolve_base(self.repo.dir, '0' * 40), '', '新分支第一次推送时 GitHub 给的全 0')
        self.assertEqual(resolve_base(self.repo.dir, self.base), self.base)
        with self.assertRaises(ValueError):
            resolve_base(self.repo.dir, 'f' * 40)

    def test_commit_mode_compares_each_commit_with_its_parent(self):
        self.repo.write('src/a.py', 650)
        self.repo.put('src/new.py', [wide(170)])
        self.repo.git('add', '-A')
        self.repo.git('commit', '-q', '-m', '第一个')
        first = self.repo.git('rev-parse', 'HEAD').strip()
        self.repo.write('src/small.py', 120)
        self.repo.git('commit', '-q', '-am', '第二个')
        second = self.repo.git('rev-parse', 'HEAD').strip()
        self.repo.put('src/untracked.py', [wide(170)])
        changes = sorted((c.path, c.before, c.after) for c in collect_changes(self.repo.dir, commit=first, config=CONFIG))
        self.assertEqual(changes, [('src/a.py', 600, 650), ('src/new.py', None, 1)], '只看这个提交自己改了什么')
        changes = [(c.path, c.before, c.after) for c in collect_changes(self.repo.dir, commit=second, config=CONFIG)]
        self.assertEqual(changes, [('src/small.py', 100, 120)], '工作区里还没加进 git 的文件不算进提交')
        self.assertEqual([(w.path, w.line) for w in find_wide_lines(self.repo.dir, commit=first, config=CONFIG)], [('src/new.py', 1)])
        self.assertEqual(find_wide_lines(self.repo.dir, commit=second, config=CONFIG), [])
        self.repo.git('switch', '-q', '-c', 'side', self.base)
        self.repo.write('src/side.py', 3)
        self.repo.git('add', '-A')
        self.repo.git('commit', '-q', '-m', '旁支')
        self.repo.git('switch', '-q', 'main')
        self.repo.git('merge', '-q', '--no-edit', 'side')
        subjects = [message.split('\n')[0] for _, message in commits_since(self.repo.dir, self.base)]
        self.assertCountEqual(subjects, ['第一个', '第二个', '旁支'], '合并提交本身不算，它带进来的提交各查各的')
        self.assertLess(subjects.index('第一个'), subjects.index('第二个'), '从早到晚')

    def test_width_staged(self):
        self.repo.put('src/short.py', ['# 只有短行'])
        self.repo.put('src/long.py', [wide(200)])
        self.repo.git('add', 'src/short.py')
        self.assertEqual(find_wide_lines(self.repo.dir, staged=True, config=CONFIG), [], '没暂存的长行不算进这次提交')
        self.repo.git('add', 'src/long.py')
        found = find_wide_lines(self.repo.dir, staged=True, config=CONFIG)
        self.assertEqual([(w.path, w.line, w.width) for w in found], [('src/long.py', 1, 200)])

    def test_width_old_long_line_untouched_passes(self):
        self.repo.put('src/old.py', ['# 第一行改了', wide(300), '# 第三行'])
        self.repo.git('add', '-A')
        self.assertEqual(find_wide_lines(self.repo.dir, staged=True, config=CONFIG), [], '老长行没动，放过')
        self.repo.put('src/old.py', ['# 第一行', wide(299), '# 第三行'])
        self.repo.git('add', '-A')
        found = find_wide_lines(self.repo.dir, staged=True, config=CONFIG)
        self.assertEqual([(w.path, w.line) for w in found], [('src/old.py', 2)], '改到老长行就得排短')

    def test_width_base_mode_looks_at_the_final_result(self):
        self.repo.put('src/squashed.py', ['A = 1', wide(1301)])
        self.repo.put('notes.md', [wide(400)])
        self.repo.git('add', '-A')
        self.repo.git('commit', '-q', '-m', '压成一行')
        found = find_wide_lines(self.repo.dir, base=self.base, config=CONFIG)
        self.assertEqual([(w.path, w.line, w.width) for w in found], [('src/squashed.py', 2, 1301)], '非源码文件不查')
        self.repo.put('src/squashed.py', ['A = 1', wide(80), wide(80)])
        self.repo.git('add', '-A')
        self.repo.git('commit', '-q', '-m', '重新分行')
        self.assertEqual(find_wide_lines(self.repo.dir, base=self.base, config=CONFIG), [], '中间压过行、后来排好了，看最终结果')
        self.repo.put('src/untracked.py', [wide(170)])
        found = find_wide_lines(self.repo.dir, base=self.base, config=CONFIG)
        self.assertEqual([(w.path, w.line) for w in found], [('src/untracked.py', 1)], '还没加进 git 的新文件也查')



class LinesOnlyTest(unittest.TestCase):
    """检查入口给了基准时逐个提交查（--lines-only 只查行数和行宽，部署、发版前和上次上线的版本对账用，几秒钟跑完）。
    防的问题：绕过提交前检查（--no-verify）的提交，一路带到线上没人发现；合并不压缩，每个提交都会留在 main 上"""

    def setUp(self):
        self.repo = TempRepo(make_temp_dir('guard-lines-only-'), {'src/big.py': 600})
        self.addCleanup(shutil.rmtree, self.repo.dir, True)
        entry = os.path.join(self.repo.dir, 'scripts', 'check.py')
        shutil.copy2(str(KIT_ROOT / 'scripts' / 'check.py'), entry)
        self.base = self.repo.git('rev-parse', 'HEAD').strip()

    def check(self):
        return self.repo.run(['python3', '-B', 'scripts/check.py', '--base', self.base, '--lines-only'])

    def test_only_the_two_line_rules_run(self):
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertIn('文件行数', result.stdout)
        self.assertIn('行宽', result.stdout)
        self.assertNotIn('自动测试', result.stdout, '测试和项目自己的检查留给 CI，这里不跑')

    def test_each_commit_is_held_to_the_rules(self):
        self.repo.write('src/big.py', 620)
        self.repo.git('commit', '-q', '--no-verify', '-am', '先加长')
        self.repo.write('src/big.py', 600)
        self.repo.git('commit', '-q', '-am', '再缩回去')
        result = self.check()
        self.assertEqual(result.returncode, 1, '合并不压缩，main 上每个提交都是回退点：中间那个提交让大文件变长，照样要拦')
        self.assertIn('先加长', result.stdout, '点名是哪个提交')
        self.assertNotIn('再缩回去', result.stdout)

    def test_exception_covers_only_its_own_commit(self):
        self.repo.write('src/big.py', 620)
        self.repo.put('src/wide.py', [wide(200)])
        self.repo.git('add', '-A')
        self.repo.git('commit', '-q', '--no-verify', '-m', '对照表变长\n\n行数例外：生成的对照表（用户已同意）')
        passed = self.check()
        self.assertEqual(passed.returncode, 0, passed.stdout)
        self.assertIn('对照表变长', passed.stdout, '放行的例外也点名列出来')
        self.repo.write('src/big.py', 630)
        self.repo.git('commit', '-q', '--no-verify', '-am', '顺手又加长')
        failed = self.check()
        self.assertEqual(failed.returncode, 1, '例外只管写着它的那个提交，后面的提交照查')
        self.assertIn('顺手又加长', failed.stdout)

    def test_untouched_long_file_is_reported_every_time(self):
        """防的问题：只看改动过的文件，没人碰的老文件超长多少都不报，一直是绿的"""
        self.repo.write('src/old.py', 901)
        self.repo.git('add', '-A')
        self.repo.git('commit', '-q', '--no-verify', '-m', '早就有的超长文件')
        self.base = self.repo.git('rev-parse', 'HEAD').strip()
        self.repo.write('src/small.py', 10)
        result = self.check()
        self.assertEqual(result.returncode, 1, '这次没改到它，也要报')
        self.assertIn('src/old.py：901 行', result.stdout)
        self.assertIn('skip_paths', result.stdout, '报错写明用户同意留着的登记在哪')
        self.allow('src/old.py')
        self.assertEqual(self.check().returncode, 0, '登记过的不再报')

    def test_changed_long_file_is_reported_once(self):
        self.repo.write('src/new.py', 901)
        output = self.check().stdout
        self.assertEqual(output.count('src/new.py'), 1, '比对改动时已经报过的，查全部文件时不再报一遍：' + output)

    def allow(self, path):
        config = os.path.join(self.repo.dir, 'scripts', 'guard', 'guard.json')
        with open(config, encoding='utf-8') as file:
            raw = json.load(file)
        raw['skip_paths']['值'] = raw['skip_paths']['值'] + [path]
        with open(config, 'w', encoding='utf-8') as file:
            json.dump(raw, file, ensure_ascii=False)

    def test_uncommitted_changes_count_too(self):
        self.repo.write('src/big.py', 610)
        result = self.check()
        self.assertEqual(result.returncode, 1, '本机跑时，还没提交的改动也查')
        self.assertIn('还没提交的改动', result.stdout)

    def test_a_secret_in_an_earlier_commit_is_found(self):
        token = 'gh' + 'p_' + 'a1B2' * 9
        self.repo.put('src/b.py', [f'TOKEN = "{token}"'])
        self.repo.git('add', '-A')
        self.repo.git('commit', '-q', '-m', '带了密钥')
        self.repo.put('src/b.py', ['TOKEN = ""'])
        self.repo.git('commit', '-q', '-am', '删掉密钥')
        result = self.repo.run(['python3', '-B', 'scripts/check.py', '--base', self.base])
        content = result.stdout.split('✗ 不该提交的内容')
        self.assertEqual(len(content), 2, '后面的提交删掉了，密钥还在 main 的历史里：' + result.stdout)
        self.assertIn('带了密钥', content[1].split('\n✓')[0].split('\n✗')[0])

    def test_bypassed_commits_are_caught(self):
        self.repo.write('src/big.py', 620)
        self.repo.git('commit', '-q', '--no-verify', '-am', '绕过提交前检查')
        self.assertEqual(self.check().returncode, 1, '超过 500 行的文件又变长，要拦下')
        self.repo.git('commit', '-q', '--allow-empty', '-m', '行数例外：拆开要先改调用方（用户已同意）')
        self.assertEqual(self.check().returncode, 1, '例外要写在改到那个文件的提交里，空提交不算')


class TestDirsTest(unittest.TestCase):
    """检查入口「自动测试」那一步跑哪几个目录下的 unittest（guard.json 的 test_dirs，默认 tests）。
    防的问题：项目自己的测试要特别的运行环境（模块搜索路径、依赖），已经由「本项目自己的检查」跑过，
    套件这一步再从 tests 整个跑一遍，就会报错或跑两遍"""

    def setUp(self):
        self.repo = TempRepo(make_temp_dir('guard-test-dirs-'), {})
        self.addCleanup(shutil.rmtree, self.repo.dir, True)
        shutil.copy2(str(KIT_ROOT / 'scripts' / 'check.py'), os.path.join(self.repo.dir, 'scripts', 'check.py'))
        self.repo.put('tests/__init__.py', [''])
        self.repo.put('tests/guard/__init__.py', [''])
        self.repo.put('tests/guard/test_kit.py', ['import unittest', '', '', 'class KitTest(unittest.TestCase):',
                                                  '    def test_ok(self):', '        pass'])
        self.repo.put('tests/test_project.py', ['import module_only_on_the_project_path  # noqa: F401'])

    def step_result(self, test_dirs=None):
        if test_dirs is not None:
            path = os.path.join(self.repo.dir, 'scripts', 'guard', 'guard.json')
            with open(path, encoding='utf-8') as file:
                raw = json.load(file)
            raw['test_dirs'] = {'说明': '测试用', '值': test_dirs}
            with open(path, 'w', encoding='utf-8') as file:
                json.dump(raw, file, ensure_ascii=False)
        output = self.repo.run(['python3', '-B', 'scripts/check.py']).stdout
        # 从这一步的标题行（✓ 或 ✗ 开头）取起；别的步骤的提醒里也可能提到「自动测试」
        return output[re.search(r'^[✓✗] 自动测试', output, re.M).start():]

    def test_by_default_everything_under_tests_runs(self):
        self.assertTrue(self.step_result().startswith('✗'), '默认跑 tests 下全部，项目那份要的模块找不到，报红')

    def test_only_the_listed_folders_run(self):
        step = self.step_result(['tests/guard'])
        self.assertTrue(step.startswith('✓'), step)
        self.assertIn('Ran 1 test', step, '只跑了 tests/guard 那一条')


if __name__ == '__main__':
    unittest.main()
