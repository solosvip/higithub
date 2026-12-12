"""护栏脚本（scripts/guard/）的测试。

scripts/guard/ 下的模块按文件名直接互相引用（钩子是直接按文件路径运行的），
所以测试先把那个目录放到模块搜索路径最前面。模块名都起得比较独特，不会和项目自己的模块撞名。
"""
import os
import sys

GUARD_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'scripts', 'guard')
if GUARD_DIR not in sys.path:
    sys.path.insert(0, GUARD_DIR)
