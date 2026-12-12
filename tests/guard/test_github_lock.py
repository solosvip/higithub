"""GitHub 锁核对：核对逻辑是纯函数，用 GitHub 真实返回的样子做夹具；命令行用假的 gh 整条跑，不联网。

防的问题：锁丢了或被改弱（保护没了、管理员能绕过、允许强推删除、允许压缩合并、仓库被转走、本机钩子没启用）
却没人发现；约定本身被悄悄放松；核对时误发写请求；必过检查的名字和检查流程对不上，PR 永远合不进去；
免费账号的私有仓库商定了不锁 main，体检却每次报「锁不对」，AI 照提示永远不合并；
用户定了先不建仓库，体检却每次报「约定没填好」、记一条日志，看着像初始化永远没做完。
"""
import copy
import json
import os
import shutil
import sys
import unittest

import github_lock
from github_lock import (LockUnknown, apply_requests, compare_lock, contract_notes, contract_problems, fetch_live_state,
                         unfilled_items, workflow_check_names, workflow_file)
from .helpers import (KIT_ROOT, PROTECTION_FIXTURE, REPO_FIXTURE, TempRepo, bin_without_gh, fill_protection_config, fixed_contract,
                      make_fake_gh, make_temp_dir, run)

KIT_CONFIG = json.loads((KIT_ROOT / 'scripts' / 'github' / 'main-protection.json').read_text(encoding='utf-8'))
CONFIG = fixed_contract(KIT_CONFIG)                                     # 套件测试不读项目自己填的值
CONFIG.update(lockMain=True, lockMainNote='', localOnlyNote='')
# 底线：只开普通合并（合并不压缩，回退才能细到某一次提交）、合并后自动删远端分支、合并前先同步最新 main。
# 用户定了和它不同的（比如这一阶段不改仓库设置，或项目一直用压缩合并、只留压缩合并，或检查一轮很慢、不要求先同步），
# 约定文件照实际写，并在 repoSettingsNote 写清哪天、谁定的
BASELINE_SETTINGS = (('allow_merge_commit', True, '关掉普通合并'), ('allow_squash_merge', False, '允许压缩合并'),
                     ('allow_rebase_merge', False, '允许变基合并'), ('delete_branch_on_merge', True, '合并后不自动删分支'))


def looser_settings(config):
    settings = config['repoSettings']
    loose = [name for key, want, name in BASELINE_SETTINGS if settings.get(key) is not want]
    if config['protection']['required_status_checks'].get('strict') is not True:
        loose.append('合并前不要求先同步最新 main')
    return loose


NO_LOCK = dict(CONFIG, lockMain=False, lockMainNote='2026-12-06 用户同意：免费账号的私有仓库上不了锁，只靠本机钩子')


class BaselineTest(unittest.TestCase):
    def test_contract_cannot_be_quietly_loosened(self):
        """这几条是「main 只经 PR 改动」的底线：要放松必须是一次有意的、经 PR 的改动，并同步改这里"""
        protection, settings = KIT_CONFIG['protection'], KIT_CONFIG['repoSettings']
        self.assertEqual(KIT_CONFIG['branch'], 'main')
        self.assertIs(protection['enforce_admins'], True, '管理员也要受限：AI 用的就是管理员账号')
        self.assertIs(protection['allow_force_pushes'], False)
        self.assertIs(protection['allow_deletions'], False)
        self.assertEqual(protection['required_pull_request_reviews']['required_approving_review_count'], 0)
        checks = protection['required_status_checks']['checks']
        self.assertTrue(checks, '至少一项必过检查')
        self.assertTrue(all(c.get('context') and c.get('app_id') == 15368 for c in checks), '必过检查来自 GitHub Actions、有名字')
        merges = ('allow_merge_commit', 'allow_squash_merge', 'allow_rebase_merge')
        self.assertTrue(any(settings.get(key) is True for key in merges), '至少开一种合并方式，否则 PR 合不进 main')
        loose = looser_settings(KIT_CONFIG)
        if loose:
            self.assertTrue(str(KIT_CONFIG.get('repoSettingsNote') or '').strip(),
                            f'仓库设置比底线松（{"、".join(loose)}），要在 repoSettingsNote 写清哪天、谁定的')
        if KIT_CONFIG.get('lockMain', True) is not True:
            self.assertTrue(str(KIT_CONFIG.get('lockMainNote') or '').strip(), '约定不锁 main，要写清哪天、谁同意的')

    def test_looser_settings_are_named(self):
        self.assertEqual(looser_settings(CONFIG), [], '套件的约定就是底线')
        loose = copy.deepcopy(CONFIG)
        loose['repoSettings'].update(allow_squash_merge=True, delete_branch_on_merge=False)
        self.assertEqual(looser_settings(loose), ['允许压缩合并', '合并后不自动删分支'])
        squash_only = copy.deepcopy(CONFIG)
        squash_only['repoSettings'].update(allow_merge_commit=False, allow_squash_merge=True)
        self.assertEqual(looser_settings(squash_only), ['关掉普通合并', '允许压缩合并'],
                         '只用压缩合并的项目可以关掉普通合并，但和底线不同，要在 repoSettingsNote 写清谁定的')
        no_sync = copy.deepcopy(CONFIG)
        no_sync['protection']['required_status_checks']['strict'] = False
        self.assertEqual(looser_settings(no_sync), ['合并前不要求先同步最新 main'],
                         '检查一轮很慢的项目可以不要求先同步，但和底线不同，要在 repoSettingsNote 写清谁定的')

    def test_placeholders_are_reported_until_filled(self):
        self.assertEqual(len(unfilled_items({'repo': 'OWNER/REPO', 'repoSettings': {'private': '按实际填'}})), 2)
        self.assertEqual(unfilled_items(CONFIG), [])
        self.assertEqual(len(unfilled_items(dict(CONFIG, repo='不带斜杠'))), 1)
        self.assertEqual(unfilled_items(NO_LOCK), [])
        self.assertIn('lockMainNote', unfilled_items(dict(NO_LOCK, lockMainNote=' '))[0], '不锁 main 却没写谁同意的')
        self.assertIn('true 或 false', unfilled_items(dict(CONFIG, lockMain='否'))[0])

    def test_check_entry_reminds_placeholders_unless_local_only(self):
        placeholder = {'repo': 'OWNER/REPO', 'repoSettings': {'private': '按实际填'}}
        self.assertEqual(len(contract_notes(placeholder)), 2)
        local = dict(placeholder, localOnlyNote='2026-12-06 用户定：先只在本机用')
        self.assertEqual(contract_notes(local), [], '用户定了先不建仓库，占位是约定好的，检查入口不再提醒')
        self.assertEqual(contract_notes(CONFIG), [])

    def test_required_check_matches_the_workflow(self):
        workflow = (KIT_ROOT / workflow_file(KIT_CONFIG)).read_text(encoding='utf-8')
        required = KIT_CONFIG['protection']['required_status_checks']['checks'][0]['context']
        self.assertIn(required, workflow_check_names(workflow))
        self.assertEqual(contract_problems(KIT_CONFIG, workflow), [], '约定和检查流程要对得上（项目留用自己的检查流程时也一样）')
        renamed = copy.deepcopy(KIT_CONFIG)
        renamed['protection']['required_status_checks']['checks'][0]['context'] = '没有这个任务'
        self.assertEqual(len(contract_problems(renamed, workflow)), 1, '两边名字对不上，要报红')
        self.assertEqual(len(contract_problems(KIT_CONFIG, None)), 1, '没有检查流程，要报红')
        self.assertEqual(workflow_file({}), '.github/workflows/check.yml', '没写 workflow 就是套件自带的检查流程')
        own = dict(KIT_CONFIG, workflow='.github/workflows/pr-checks.yml')
        self.assertEqual(workflow_file(own), '.github/workflows/pr-checks.yml', '项目原有的检查流程可以原样留用')
        self.assertIn('pr-checks.yml', contract_problems(own, None)[0], '报红时说的是约定里写的那个文件')

    def test_workflow_check_names(self):
        text = '\n'.join([
            'name: ci', 'on: [push]', 'jobs:', '  build:', '    name: 构建与测试', '    runs-on: ubuntu-latest', '    steps:',
            '      - name: 不是任务名', '        run: echo', '  lint:  # 注释', '    runs-on: ubuntu-latest',
        ])
        self.assertEqual(workflow_check_names(text), {'构建与测试', 'lint'})


class CompareTest(unittest.TestCase):
    def problems(self, repo=None, protection='默认', hooks='.githooks', note=None):
        live_repo = dict(REPO_FIXTURE, **(repo or {}))
        live_protection = copy.deepcopy(PROTECTION_FIXTURE) if protection == '默认' else protection
        return compare_lock(CONFIG, live_repo, live_protection, hooks, note)

    def test_consistent(self):
        self.assertEqual(self.problems(), [])

    def test_each_problem_is_one_plain_sentence(self):
        reviews = PROTECTION_FIXTURE['required_pull_request_reviews']
        checks = PROTECTION_FIXTURE['required_status_checks']
        p = PROTECTION_FIXTURE
        cases = [
            ('保护没了', {'protection': None}, '没有受保护'),
            ('管理员能绕过', {'protection': dict(p, enforce_admins={'enabled': False})}, '管理员'),
            ('不再要求经 PR', {'protection': {k: v for k, v in p.items() if k != 'required_pull_request_reviews'}}, '经 PR'),
            ('合并要审批了', {'protection': dict(p, required_pull_request_reviews=dict(reviews, required_approving_review_count=1))}, '批准'),
            ('允许强推', {'protection': dict(p, allow_force_pushes={'enabled': True})}, '强推'),
            ('允许删除', {'protection': dict(p, allow_deletions={'enabled': True})}, '删除'),
            ('必过检查被去掉', {'protection': {k: v for k, v in p.items() if k != 'required_status_checks'}}, '必过的检查'),
            ('不再要求先同步', {'protection': dict(p, required_status_checks=dict(checks, strict=False))}, '同步最新 main'),
            ('必过检查换了名字', {'protection': dict(p, required_status_checks=dict(checks, checks=[{'context': 'ci', 'app_id': 15368}]))},
             '必过检查的名字'),
            ('多出没登记的必过检查', {'protection': dict(p, required_status_checks=dict(
                checks, checks=[{'context': 'check', 'app_id': 15368}, {'context': 'ci', 'app_id': 15368}]))}, '必过检查的清单'),
            ('必过检查换了来源', {'protection': dict(p, required_status_checks=dict(checks, checks=[{'context': 'check', 'app_id': 1}]))},
             '来源'),
            ('仓库不再私有', {'repo': {'private': False}}, '私有'),
            ('允许压缩合并', {'repo': {'allow_squash_merge': True}}, '压缩'),
            ('允许变基合并', {'repo': {'allow_rebase_merge': True}}, '变基'),
            ('合并后不再自动删分支', {'repo': {'delete_branch_on_merge': False}}, '自动删'),
            ('仓库被转走', {'repo': {'full_name': 'someone-else/demo'}}, '转移'),
            ('本机没启用 git 钩子', {'hooks': None}, 'git 钩子'),
            ('本机钩子目录指错了', {'hooks': '.git/hooks'}, 'git 钩子'),
        ]
        for case, patch, expected in cases:
            with self.subTest(case=case):
                found = self.problems(**patch)
                self.assertEqual(len(found), 1, f'{case}：应当恰好报一条，实际：{found}')
                self.assertIn(expected, found[0])

    def test_several_problems_at_once(self):
        self.assertEqual(len(self.problems(repo={'private': False}, protection=None)), 2)

    def test_repo_missing_and_free_plan_note(self):
        self.assertIn('找不到仓库', compare_lock(CONFIG, None, None, '.githooks')[0])
        found = self.problems(protection=None, note='上不了锁：免费账号下的私有仓库')
        self.assertEqual(found, ['上不了锁：免费账号下的私有仓库'])

    def test_agreed_no_lock_checks_only_settings_and_hooks(self):
        self.assertEqual(compare_lock(NO_LOCK, REPO_FIXTURE, None, '.githooks'), [], '商定不锁时，main 没保护不算问题')
        drift = compare_lock(NO_LOCK, dict(REPO_FIXTURE, allow_squash_merge=True), None, None)
        self.assertEqual(len(drift), 2, '仓库设置和本机钩子照样要核对')


class FetchTest(unittest.TestCase):
    def fake(self, responses):
        calls = []

        def run_gh(args, stdin_text):
            calls.append(args)
            return responses['protection' if args[-1].endswith('/protection') else 'repo']
        return run_gh, calls

    def test_read_only_requests(self):
        run_gh, calls = self.fake({'repo': (0, json.dumps(REPO_FIXTURE), ''), 'protection': (0, json.dumps(PROTECTION_FIXTURE), '')})
        live = fetch_live_state(CONFIG, run_gh)
        self.assertEqual(live['repo']['full_name'], 'acme/demo')
        self.assertEqual(calls, [['api', 'repos/acme/demo'], ['api', 'repos/acme/demo/branches/main/protection']], '只发不带选项的 GET')

    def test_github_answers(self):
        ok_repo = (0, json.dumps(REPO_FIXTURE), '')
        not_protected = fetch_live_state(CONFIG, self.fake({'repo': ok_repo, 'protection': (1, '', 'gh: Branch not protected (HTTP 404)')})[0])
        self.assertIsNone(not_protected['protection'])
        gone = fetch_live_state(CONFIG, self.fake({'repo': (1, '', 'gh: Not Found (HTTP 404)'), 'protection': (1, '', '')})[0])
        self.assertIsNone(gone['repo'])
        upgrade = (1, '', 'gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)')
        self.assertIn('免费账号', fetch_live_state(CONFIG, self.fake({'repo': ok_repo, 'protection': upgrade})[0])['note'])
        with self.assertRaisesRegex(LockUnknown, '第一次推送'):
            fetch_live_state(CONFIG, self.fake({'repo': ok_repo, 'protection': (1, '', 'gh: Branch not found (HTTP 404)')})[0])
        self.assertIn('lockMain', fetch_live_state(CONFIG, self.fake({'repo': ok_repo, 'protection': upgrade})[0])['note'],
                      '上不了锁时要说清商定不锁怎么写')
        run_gh, calls = self.fake({'repo': ok_repo, 'protection': upgrade})
        self.assertIsNone(fetch_live_state(NO_LOCK, run_gh)['protection'])
        self.assertEqual(calls, [['api', 'repos/acme/demo']], '商定不锁 main 时不去读 main 的保护')
        with self.assertRaisesRegex(LockUnknown, 'gh auth status'):
            fetch_live_state(CONFIG, self.fake({'repo': (4, '', 'To get started with GitHub CLI, please run:  gh auth login'),
                                                'protection': (4, '', '')})[0])

    def test_apply_requests_send_the_contract_verbatim(self):
        requests = apply_requests(CONFIG)
        self.assertEqual([(method, path) for method, path, _ in requests],
                         [('PATCH', 'repos/acme/demo'), ('PUT', 'repos/acme/demo/branches/main/protection')])
        self.assertEqual(requests[0][2], CONFIG['repoSettings'])
        self.assertEqual(requests[1][2], CONFIG['protection'])
        self.assertEqual([method for method, _, _ in apply_requests(NO_LOCK)], ['PATCH'], '商定不锁 main 时不碰 main 的保护')


class CommandLineTest(unittest.TestCase):
    """命令行整条跑：假的 gh 放在 PATH 最前面，按场景吐 GitHub 的返回值"""

    def setUp(self):
        self.temp = make_temp_dir('guard-github-lock-')
        self.repo = TempRepo(os.path.join(self.temp, 'repo'), files={'README.md': 1})
        self.repo.git('config', 'core.hooksPath', '.githooks')
        self.repo.git('remote', 'add', 'origin', 'https://github.com/acme/demo.git')  # 只是登记，假的 gh 不会去连
        fill_protection_config(self.repo.dir)
        self.fake_dir = os.path.join(self.temp, 'fake-bin')
        self.calls = make_fake_gh(self.fake_dir)

    def tearDown(self):
        shutil.rmtree(self.temp, ignore_errors=True)

    def lock(self, scenario, *args, path=None):
        env = {'PATH': path or f'{self.fake_dir}{os.pathsep}{os.environ.get("PATH", "")}', 'FAKE_GH_SCENARIO': scenario}
        return run([sys.executable, os.path.join(self.repo.dir, 'scripts/guard/github_lock.py'), *args], self.repo.dir, None, env)

    def test_exit_codes(self):
        ok = self.lock('ok')
        self.assertEqual(ok.returncode, 0, ok.stdout + ok.stderr)
        self.assertIn('一致', ok.stdout)
        for scenario, expected in [('unprotected', '没有受保护'), ('weakened', '管理员'), ('gone', '找不到仓库'), ('upgrade', '免费账号')]:
            with self.subTest(scenario=scenario):
                result = self.lock(scenario)
                self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
                self.assertIn(expected, result.stderr)
                self.assertIn('github_lock.py --apply', result.stderr, '要告诉怎么恢复')
                self.assertIn('先告诉用户', result.stderr)
        for scenario in ['noauth', 'nobranch']:
            with self.subTest(scenario=scenario):
                result = self.lock(scenario)
                self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
                self.assertIn('没能核对', result.stderr)
        no_gh = self.lock('ok', path=bin_without_gh(os.path.join(self.temp, 'only-git')))
        self.assertEqual(no_gh.returncode, 2, '机器上没有 gh 时是「没能核对」')
        self.assertIn('没装 gh', no_gh.stderr)
        for args in self.calls():
            self.assertEqual(len(args), 2, f'核对只能发不带任何选项的 gh api：{args}')
            self.assertEqual(args[0], 'api')

    def test_unfilled_contract_or_no_remote_cannot_be_checked(self):
        self.repo.git('remote', 'remove', 'origin')
        no_remote = self.lock('ok')
        self.assertEqual(no_remote.returncode, 2)
        self.assertIn('还没有远端', no_remote.stderr)
        fill_protection_config(self.repo.dir, repo='OWNER/REPO')
        unfilled = self.lock('ok')
        self.assertEqual(unfilled.returncode, 2)
        self.assertIn('还没填好', unfilled.stderr)
        self.assertEqual(self.calls(), [], '约定没填好、没有远端时不去问 GitHub')

    def test_agreed_local_only_checks_only_the_git_hooks(self):
        self.repo.git('remote', 'remove', 'origin')
        fill_protection_config(self.repo.dir, repo='OWNER/REPO', private='初始化时按实际填', localOnlyNote='2026-12-06 用户定：先只在本机用')
        local = self.lock('ok')
        self.assertEqual(local.returncode, 0, local.stdout + local.stderr)
        self.assertIn('按约定还没建 GitHub 仓库（2026-12-06 用户定：先只在本机用）', local.stdout)
        self.repo.git('config', '--unset', 'core.hooksPath')
        unhooked = self.lock('ok')
        self.assertEqual(unhooked.returncode, 1, '本机 git 钩子没启用，照样要报')
        self.assertIn('core.hooksPath', unhooked.stderr)
        self.repo.git('remote', 'add', 'origin', 'https://github.com/acme/demo.git')
        self.repo.git('config', 'core.hooksPath', '.githooks')
        stale = self.lock('ok')
        self.assertEqual(stale.returncode, 2, '已经有远端了，约定却还是占位：照常报「没填好」')
        self.assertEqual(self.calls(), [], '还没建仓库、约定没填好时不去问 GitHub')

    def test_agreed_no_lock_is_consistent_not_a_warning(self):
        fill_protection_config(self.repo.dir, lockMain=False, lockMainNote='2026-12-06 用户同意只靠本机钩子')
        result = self.lock('upgrade')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('按约定 main 不上锁：2026-12-06 用户同意只靠本机钩子', result.stdout)
        self.assertIn('只允许普通合并', result.stdout, '一致的说法照约定里的合并方式说')
        self.assertNotIn('不要合并', result.stdout + result.stderr, '商定过的事不能每次开会话都拦着不让合并')
        dry = self.lock('upgrade', '--apply', '--dry-run')
        self.assertIn('PATCH repos/acme/demo', dry.stdout)
        self.assertNotIn('/protection', dry.stdout)
        self.assertIn('main 不上锁', dry.stdout)

    def test_apply_dry_run_sends_nothing(self):
        dry = self.lock('ok', '--apply', '--dry-run')
        self.assertEqual(dry.returncode, 0, dry.stderr)
        self.assertIn('PUT repos/acme/demo/branches/main/protection', dry.stdout)
        self.assertIn('"enforce_admins": true', dry.stdout)
        self.assertIn('没有发出任何请求', dry.stdout)
        for plain in ('main 只能经 PR 改', '管理员也一样受限', '检查 check 没通过的 PR 合不进去', '分支要先同步最新的 main 才能合并',
                      'main 不能强推、不能删除', '合并 PR 只允许普通合并，合并后自动删掉远端分支'):
            self.assertIn(plain, dry.stdout, '预览先用大白话列出写回以后的样子，AI 原样讲给用户，不靠它自己翻译请求')
        self.assertEqual(self.calls(), [], '--dry-run 不能调用 gh')
        self.assertNotEqual(self.lock('ok', '--dry-run').returncode, 0, '--dry-run 单独用没有意义，要报错')

    def test_merge_rule_follows_the_contract(self):
        only = {'repoSettings': {'allow_merge_commit': True, 'allow_squash_merge': False, 'allow_rebase_merge': False}}
        self.assertEqual(github_lock.merge_rule(only), '只允许普通合并')
        several = {'repoSettings': {'allow_merge_commit': True, 'allow_squash_merge': True, 'allow_rebase_merge': True}}
        self.assertEqual(github_lock.merge_rule(several), '允许普通合并、压缩合并、变基合并', '项目照实际约定开了几种，就不能说「只允许普通合并」')
        self.assertEqual(github_lock.merge_rule({'repoSettings': {}}), '一种合并方式都没开')

    def test_report_texts(self):
        self.assertIn('一致', github_lock.report(0, []))
        self.assertEqual(github_lock.report(0, ['按约定还没建仓库']), 'GitHub 锁体检：按约定还没建仓库')
        self.assertIn('没能核对（没网）', github_lock.report(2, ['没网']))
        warning = github_lock.report(1, ['允许强推：现在是是，约定是否'])
        self.assertTrue(warning.startswith('⚠'))
        self.assertIn('在恢复之前不要合并 PR', warning)


if __name__ == '__main__':
    unittest.main()
